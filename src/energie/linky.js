// Linky : récupération via Conso API (conso.boris.sh), relais des API Enedis « Metering Data ».
// Le jeton se récupère après consentement sur https://conso.boris.sh (valable 3 ans, renouvelable).
import { getMeta, setMeta } from '../ingest.js';
import { addDays, diffDays, parisNow } from '../rules.js';
import { ensureSchema } from './schema.js';

const HOST = 'https://conso.boris.sh/api';
const UA = 'energie.abpq.cc (tableau de bord personnel, github.com/vincent-bidaux)';
const TYPES = {
  daily: 'consommation_quotidienne',
  curve: 'courbe_de_charge_consommation',
  pmax: 'puissance_conso_max_quotidienne',
};
// Longueur maximale d'une requête (jours)
const SPAN = { daily: 365, curve: 7, pmax: 365 };
const MAX_HISTORY_DAYS = 6 * 365;

export class ConsoError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function linkyCredentials(env) {
  const stored = JSON.parse((await getMeta(env, 'e:linky_token')) || 'null');
  const token = env.CONSO_TOKEN || stored?.token || null;
  if (!token) return null;
  const prm = env.LINKY_PRM || stored?.prm || prmFromToken(token);
  return prm ? { token, prm } : null;
}

/** Le jeton Conso API est un JWT dont le champ `sub` liste les PRM autorisés */
export function prmFromToken(token) {
  try {
    const b = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sub = JSON.parse(atob(b + '='.repeat((4 - (b.length % 4)) % 4))).sub;
    return Array.isArray(sub) ? String(sub[0]) : sub ? String(sub) : null;
  } catch { return null; }
}
export function tokenExpiry(token) {
  try {
    const b = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(b + '='.repeat((4 - (b.length % 4)) % 4))).exp;
    return exp ? new Date(exp * 1000).toISOString().slice(0, 10) : null;
  } catch { return null; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(cred, type, start, end) {
  const params = new URLSearchParams({ dateDebut: start, dateFin: end, pointId: cred.prm });
  const r = await fetch(`${HOST}/${TYPES[type]}?${params}`, {
    headers: { authorization: `Bearer ${cred.token}`, accept: 'application/json', 'user-agent': UA },
    signal: AbortSignal.timeout(25000),
  });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* texte brut */ }
  if (!r.ok) throw new ConsoError(r.status, (body && (body.message || body.error?.message || body.error)) || text.slice(0, 160) || `HTTP ${r.status}`);
  return body;
}

// ——— Lecture des réponses (formats « Metering Data v5 » et anciens « interval_reading ») ———

const pad = (n) => String(n).padStart(2, '0');
const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function parisParts(ts) {
  const p = Object.fromEntries(PARIS.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute };
}
/** Date/heure locale (Paris) d'un horodatage Enedis, éventuellement décalé de `shiftMin` minutes */
export function localTime(d, shiftMin = 0) {
  const s = String(d).trim();
  if (/([zZ]|[+-]\d\d:?\d\d)$/.test(s)) return parisParts(Date.parse(s.replace(' ', 'T')) + shiftMin * 60e3);
  const m = s.match(/^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) + shiftMin * 60e3;
  const x = new Date(ms);
  return { date: `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`, hour: x.getUTCHours(), minute: x.getUTCMinutes() };
}

/** Points { d, v, unit } quelle que soit la forme de la réponse */
export function points(body) {
  if (!body) return [];
  if (Array.isArray(body.grandeur)) {
    return body.grandeur.flatMap((g) => (g.points || []).map((p) => ({ d: p.d, v: p.v == null ? null : Number(p.v), unit: g.unite || '', pas: body.pas })));
  }
  const ir = body.interval_reading || body.meter_reading?.interval_reading;
  const unit = body.reading_type?.unit || body.meter_reading?.reading_type?.unit || '';
  if (Array.isArray(ir)) return ir.map((p) => ({ d: p.date, v: p.value == null ? null : Number(p.value), unit, pas: p.interval_length }));
  return [];
}
const scale = (unit) => (/^k/i.test(unit) ? 1000 : 1);
const pasMinutes = (pas) => { const m = String(pas || '').match(/PT(\d+)M/i); return m ? +m[1] : null; };

export function parseDaily(body) {
  return points(body).filter((p) => Number.isFinite(p.v)).map((p) => ({ date: localTime(p.d).date, wh: Math.round(p.v * scale(p.unit)) }));
}
export function parsePmax(body) {
  return points(body).filter((p) => Number.isFinite(p.v)).map((p) => {
    const t = localTime(p.d);
    const hasTime = /\d\d:\d\d/.test(String(p.d));
    return { date: t.date, va: Math.round(p.v * scale(p.unit)), at: hasTime ? `${pad(t.hour)}:${pad(t.minute)}` : null };
  });
}

/**
 * Courbe de charge → { 'YYYY-MM-DD': [48 Wh] }.
 * Enedis donne la puissance moyenne (W) sur l'intervalle ; l'horodatage marque la fin de l'intervalle
 * (convention historique) ou son début : on le détecte à partir du premier point de la plage demandée.
 */
export function parseCurve(body, start) {
  const pts = points(body).filter((p) => Number.isFinite(p.v));
  if (!pts.length) return {};
  let step = pasMinutes(pts[0].pas);
  if (!step && pts.length > 1) {
    const a = localTime(pts[0].d), b = localTime(pts[1].d);
    step = ((b.hour * 60 + b.minute) - (a.hour * 60 + a.minute) + 1440) % 1440 || 30;
  }
  step = step || 30;
  const first = localTime(pts[0].d);
  const startConvention = first.date === start && first.hour === 0 && first.minute === 0;
  const days = {};
  for (const p of pts) {
    const t = localTime(p.d, startConvention ? 0 : -step);
    if (!t) continue;
    const wh = p.v * scale(p.unit) * (step / 60);
    const arr = (days[t.date] ||= new Array(48).fill(null));
    const minute = t.hour * 60 + t.minute;
    if (step <= 30) {
      const i = Math.floor(minute / 30);
      arr[i] = (arr[i] || 0) + wh;
    } else { // pas de 60 min : réparti sur deux créneaux
      const n = step / 30;
      for (let k = 0; k < n; k++) {
        const i = Math.floor(minute / 30) + k;
        if (i < 48) arr[i] = (arr[i] || 0) + wh / n;
      }
    }
  }
  for (const d of Object.keys(days)) days[d] = days[d].map((x) => (x == null ? null : Math.round(x)));
  return days;
}

// ——— Écriture ———

async function upsert(env, rows, cols) {
  if (!rows.length) return 0;
  const t = Date.now();
  const set = cols.map((c) => `${c} = excluded.${c}`).join(', ');
  const st = rows.map((r) => env.DB.prepare(
    `INSERT INTO e_elec (date, ${cols.join(', ')}, src, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, 'linky', ?)
     ON CONFLICT(date) DO UPDATE SET ${set}, updated_at = excluded.updated_at`,
  ).bind(r.date, ...cols.map((c) => r[c] ?? null), t));
  for (let i = 0; i < st.length; i += 80) await env.DB.batch(st.slice(i, i + 80));
  return rows.length;
}
export const saveDaily = (env, rows) => upsert(env, rows.map((r) => ({ date: r.date, wh: r.wh })), ['wh']);
export const savePmax = (env, rows) => upsert(env, rows.map((r) => ({ date: r.date, pmax: r.va, pmax_at: r.at })), ['pmax', 'pmax_at']);
export async function saveCurve(env, days) {
  // Ne garde que les journées complètes (≥ 46 créneaux renseignés, pour les changements d'heure)
  const rows = Object.entries(days)
    .filter(([, a]) => a.filter((x) => x != null).length >= 46)
    .map(([date, a]) => ({ date, curve: JSON.stringify(a) }));
  return upsert(env, rows, ['curve']);
}

// ——— Synchronisation ———

/**
 * Une passe de synchronisation :
 *  1. les 10 derniers jours (journalier, puissance max, courbe) — une fois par créneau horaire prévu ;
 *  2. le rattrapage de l'historique, `budget` requêtes au plus.
 */
export async function syncLinky(env, { budget = 8, force = false } = {}) {
  await ensureSchema(env);
  const cred = await linkyCredentials(env);
  if (!cred) return { skipped: 'no_token' };
  const st = JSON.parse((await getMeta(env, 'e:linky')) || '{}');
  const paris = parisNow();
  const today = paris.date, yesterday = addDays(today, -1);
  const log = [];
  let calls = 0;
  const run = async (type, start, end) => {
    calls++;
    if (calls > 1) await sleep(400);
    const body = await call(cred, type, start, end);
    log.push(`${type} ${start}→${end}`);
    return body;
  };
  try {
    // 1. Récent : à 8 h, 10 h, 13 h et 19 h (heure de Paris), tant que la veille manque
    const haveYesterday = st.lastCurve >= yesterday && st.lastDaily >= yesterday;
    const slot = [8, 10, 13, 19].includes(paris.hour) && st.recentAt?.slice(0, 13) !== `${today}T${String(paris.hour).padStart(2, '0')}`;
    if (force || (!haveYesterday && slot) || !st.recentAt) {
      const from = addDays(today, -10);
      const daily = parseDaily(await run('daily', from, today));
      await saveDaily(env, daily);
      const pm = parsePmax(await run('pmax', from, today));
      await savePmax(env, pm);
      const curveFrom = addDays(today, -7);
      const cv = parseCurve(await run('curve', curveFrom, today), curveFrom);
      await saveCurve(env, cv);
      const lastOf = (arr) => arr.map((x) => x.date).sort().at(-1);
      st.lastDaily = lastOf(daily) || st.lastDaily;
      st.lastCurve = Object.keys(cv).filter((d) => cv[d].filter((x) => x != null).length >= 46).sort().at(-1) || st.lastCurve;
      st.recentAt = `${today}T${String(paris.hour).padStart(2, '0')}`;
      st.dailyFrom ||= from;
      st.pmaxFrom ||= from;
      st.curveFrom ||= curveFrom;
    }
    // 2. Rattrapage de l'historique, du plus récent au plus ancien
    const limit = addDays(today, -MAX_HISTORY_DAYS);
    for (const type of ['daily', 'pmax', 'curve']) {
      const fromKey = `${type}From`, doneKey = `${type}Done`, emptyKey = `${type}Empty`;
      while (!st[doneKey] && st[fromKey] && calls < budget) {
        const end = st[fromKey];
        const start = addDays(end, -SPAN[type]);
        if (start < limit) { st[doneKey] = true; break; }
        let n = 0;
        try {
          const body = await run(type, start, end);
          if (type === 'daily') { const rows = parseDaily(body); n = rows.length; await saveDaily(env, rows); }
          if (type === 'pmax') { const rows = parsePmax(body); n = rows.length; await savePmax(env, rows); }
          if (type === 'curve') { n = await saveCurve(env, parseCurve(body, start)); }
        } catch (e) {
          // Enedis répond 4xx (hors authentification) quand il n'y a plus de données plus anciennes
          if (e instanceof ConsoError && e.status >= 400 && e.status < 500 && ![401, 403, 429].includes(e.status)) n = 0;
          else throw e;
        }
        st[fromKey] = start;
        st[emptyKey] = n ? 0 : (st[emptyKey] || 0) + 1;
        if (st[emptyKey] >= (type === 'curve' ? 4 : 2)) st[doneKey] = true;
      }
    }
    st.ok = true; st.error = null; st.at = Date.now(); st.lastOk = Date.now();
    st.prm = cred.prm.replace(/^(\d{4})\d+(\d{4})$/, '$1••••••$2');
    st.expires = tokenExpiry(cred.token);
  } catch (e) {
    st.ok = false; st.at = Date.now();
    st.error = e instanceof ConsoError ? `${e.status} — ${e.message}` : String(e?.message || e).slice(0, 200);
    if (e instanceof ConsoError && (e.status === 401 || e.status === 403)) st.authError = true;
  }
  st.calls = calls;
  await setMeta(env, 'e:linky', st);
  return { calls, log, ok: st.ok, error: st.error };
}

export { diffDays };
