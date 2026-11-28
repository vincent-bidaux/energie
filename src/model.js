// Prévision « Tempo maison » : reproduction de l'algorithme RTE à partir d'une météo d'ensemble.
// consommation nette prévue = conso(température, calendrier) − éolien(vent 100 m) − solaire(rayonnement)
// → normalisation RTE (C_std) → seuils blanc/rouge avec stocks → décision jour par jour, pour chaque membre.
// Modèle entraîné hors ligne (2016 → 2026) : voir docs/MODELE.md et le dossier model/.
import M from './model.json';
import { addDays, allowedColors, diffDays, isHoliday, parisNow, seasonOf, seasonStart, weekday } from './rules.js';
import { RED_TUNNEL_MAX, RED_GUIDE } from './forecast.js';

const UA = { 'user-agent': 'energie.abpq.cc/tempo (+https://energie.abpq.cc/tempo/)' };
const ENS = 'https://ensemble-api.open-meteo.com/v1/ensemble';
const NOISE_DRAWS = 4;

async function getJSON(url, timeout = 25000) {
  const r = await fetch(url, { headers: { accept: 'application/json', ...UA }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} → HTTP ${r.status}`);
  const j = await r.json();
  if (j && j.error) throw new Error(j.reason || 'erreur Open-Meteo');
  return j;
}

// ——— outils numériques ———
const pc = (v) => { // courbe de puissance générique
  const { cutIn, rated, cutOut } = M.wind.powerCurve;
  if (v == null || v > cutOut) return 0;
  const x = Math.min(1, Math.max(0, (v - cutIn) / (rated - cutIn)));
  return x * x * (3 - 2 * x);
};
const clamp01 = (x) => Math.min(1, Math.max(0, x));
function quantile(arr, q) {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}
// générateur pseudo-aléatoire déterministe (mulberry32) + loi normale (Box-Muller)
function rng(seed) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

/** Variables de consommation (identiques à model/train.py) */
function consFeatures(date, t0, t1, t2) {
  const [a, b, c] = M.cons.smoothing;
  const te = a * t0 + b * t1 + c * t2;
  const wd = (weekday(date) + 6) % 7; // 0 = lundi (comme Python)
  const hol = isHoliday(date);
  const doy = diffDays(`${date.slice(0, 4)}-01-01`, date) + 1;
  const bridge = (wd === 0 && isHoliday(addDays(date, 1))) || (wd === 4 && isHoliday(addDays(date, -1)));
  const m = +date.slice(5, 7), d = +date.slice(8, 10);
  const f = {
    hdd17: Math.max(0, 17 - te), hdd12: Math.max(0, 12 - te), hdd7: Math.max(0, 7 - te), hdd2: Math.max(0, 2 - te),
    cdd20: Math.max(0, te - 20), cdd24: Math.max(0, te - 24),
    hol: +hol, bridge: +bridge, xmas: +((m === 12 && d >= 22) || (m === 1 && d <= 2)), aug: +(m === 8 && d <= 25),
    sob: 1, covid: 0,
  };
  f.hdd12_wk = f.hdd12 * (wd < 5 && !hol ? 1 : 0);
  for (let k = 0; k < 7; k++) f[`dow${k}`] = +(wd === k);
  for (const k of [1, 2]) { f[`cos${k}`] = Math.cos(2 * Math.PI * k * doy / 365.25); f[`sin${k}`] = Math.sin(2 * Math.PI * k * doy / 365.25); }
  return f;
}
export function predictCons(date, t0, t1, t2) {
  const f = consFeatures(date, t0, t1, t2);
  let y = M.cons.intercept;
  for (const [k, c] of Object.entries(M.cons.coef)) y += c * (f[k] || 0);
  return y;
}
export function predictWind(pcBySite, cap) {
  let cf = M.wind.intercept;
  for (const [site, c] of Object.entries(M.wind.coef)) if (c) cf += c * (pcBySite[site] ?? 0);
  return clamp01(cf) * cap;
}
export function predictSolar(radSum, cap) {
  const r = radSum / 1000;
  return clamp01(M.solar.intercept + M.solar.rad * r + M.solar.rad2 * r * r) * cap;
}
export function cstd(net, st) {
  return (net - st.q40) / ((st.q80 - st.q40) * Math.exp(-M.algo.gamma * (st.tq30 - M.algo.kappa)));
}
export function thresholds(date, stockWR, stockR) {
  const jour = diffDays(seasonStart(seasonOf(date)), date) + 1;
  const [a, b, c] = M.algo.white, [d, e, f] = M.algo.red;
  return { white: a - b * jour - c * stockWR, red: d - e * jour - f * stockR };
}

// ——— météo d'ensemble → journées Tempo par membre ———
const windSites = () => M.sites.wind.filter(([n]) => M.wind.coef[n] > 0);

function memberKeys(hourly, v) {
  return Object.keys(hourly).filter((k) => k === v || k.startsWith(`${v}_member`)).sort();
}

/** Agrège un tableau horaire (GMT) en journées Tempo (6 h → 6 h, heure de Paris) */
function tempoDayIndex(times) {
  const cache = new Map();
  return times.map((t) => {
    const ms = Date.parse(`${t}:00Z`);
    const key = Math.floor(ms / 36e5);
    if (!cache.has(key)) { const p = parisNow(ms - 6 * 36e5); cache.set(key, p.date); }
    return cache.get(key);
  });
}

export async function fetchEnsemble() {
  const T = M.sites.temp, W = windSites();
  const base = `models=ecmwf_ifs025&forecast_days=15&past_days=2&timezone=GMT`;
  const [jt, jw] = await Promise.all([
    getJSON(`${ENS}?latitude=${T.map((s) => s[1]).join(',')}&longitude=${T.map((s) => s[2]).join(',')}&hourly=temperature_2m,shortwave_radiation&${base}`),
    getJSON(`${ENS}?latitude=${W.map((s) => s[1]).join(',')}&longitude=${W.map((s) => s[2]).join(',')}&hourly=wind_speed_100m&wind_speed_unit=ms&${base}`),
  ]);
  return { temp: Array.isArray(jt) ? jt : [jt], wind: Array.isArray(jw) ? jw : [jw] };
}

/** → { days: [dates], members: [{ temp:{d}, rad:{d}, pc:{site:{d}} }] } */
export function ensembleToDays(ens) {
  const T = M.sites.temp, W = windSites();
  const wsum = T.reduce((s, x) => s + x[3], 0);
  const times = ens.temp[0].hourly.time;
  const dayOf = tempoDayIndex(times);
  const tKeys = memberKeys(ens.temp[0].hourly, 'temperature_2m');
  const rKeys = memberKeys(ens.temp[0].hourly, 'shortwave_radiation');
  const wKeys = memberKeys(ens.wind[0].hourly, 'wind_speed_100m');
  const n = Math.min(tKeys.length, rKeys.length, wKeys.length);
  const members = [];
  for (let m = 0; m < n; m++) {
    const acc = {};
    for (let h = 0; h < times.length; h++) {
      const d = dayOf[h];
      const a = (acc[d] ||= { t: 0, tn: 0, r: 0, rn: 0, pc: {}, pn: {} });
      let tv = 0, tw = 0, rv = 0;
      T.forEach((s, i) => {
        const x = ens.temp[i].hourly[tKeys[m]][h], y = ens.temp[i].hourly[rKeys[m]][h];
        if (x != null) { tv += x * s[3]; tw += s[3]; }
        if (y != null) rv += y * s[3];
      });
      if (tw > 0.8 * wsum) { a.t += tv / tw; a.tn++; a.r += rv / wsum; a.rn++; }
      W.forEach(([site], i) => {
        const v = ens.wind[i].hourly[wKeys[m]][h];
        if (v != null) { a.pc[site] = (a.pc[site] || 0) + pc(v); a.pn[site] = (a.pn[site] || 0) + 1; }
      });
    }
    const out = { temp: {}, rad: {}, pc: {} };
    for (const [d, a] of Object.entries(acc)) {
      if (a.tn < 22) continue; // journée incomplète
      out.temp[d] = a.t / a.tn;
      out.rad[d] = (a.r / a.rn) * 24; // somme journalière (comme l'entraînement)
      out.pc[d] = Object.fromEntries(Object.keys(a.pc).map((s) => [s, a.pc[s] / a.pn[s]]));
    }
    members.push(out);
  }
  const days = Object.keys(members[0]?.temp || {}).sort();
  return { days, members };
}

/**
 * Simulation : pour chaque membre × tirage de bruit, décision jour par jour avec stocks.
 * @param {object} o
 * @param {string[]} o.dates      jours à décider (ordre chronologique, consécutifs)
 * @param {object} o.ensDays      ensembleToDays(...)
 * @param {object} o.state        {q40,q80,tq30,windCap,solarCap}
 * @param {object} o.remaining    {WHITE, RED} au début de o.dates[0]
 * @param {Record<string,string>} o.known   couleurs déjà publiées (pour l'inertie des températures, non utilisé ici)
 */
export function simulate({ dates, ensDays, state, remaining, sigma = 1500 }) {
  const counts = Object.fromEntries(dates.map((d) => [d, { BLUE: 0, WHITE: 0, RED: 0 }]));
  const nets = Object.fromEntries(dates.map((d) => [d, []]));
  const cs = Object.fromEntries(dates.map((d) => [d, []]));
  const gauss = rng(12345);
  const tunnel = seasonOf(dates[0] || '2026-12-01') >= '2026-2027';
  let paths = 0;
  for (const mem of ensDays.members) {
    // net prévu par jour pour ce membre (sans bruit)
    const base = {};
    for (const d of dates) {
      const t0 = mem.temp[d];
      if (t0 == null) continue;
      const t1 = mem.temp[addDays(d, -1)] ?? t0, t2 = mem.temp[addDays(d, -2)] ?? t1;
      const cons = predictCons(d, t0, t1, t2);
      const wind = predictWind(mem.pc[d] || {}, state.windCap);
      const sol = predictSolar(mem.rad[d] ?? 0, state.solarCap);
      base[d] = cons - wind - sol - (M.noise.bias || 0);
    }
    for (let k = 0; k < NOISE_DRAWS; k++) {
      let sw = remaining.WHITE, sr = remaining.RED, streak = 0;
      let redsUsed = 22 - remaining.RED;
      paths++;
      for (const d of dates) {
        if (base[d] == null) continue;
        const net = base[d] + sigma * gauss();
        const c = cstd(net, state);
        if (k === 0) { nets[d].push(base[d]); cs[d].push(cstd(base[d], state)); }
        const th = thresholds(d, sw + sr, sr);
        let tr = th.red;
        const al = allowedColors(d);
        let redOk = al.includes('RED') && sr > 0 && streak < 5;
        if (tunnel && redOk) {
          const mo = +d.slice(5, 7);
          if (RED_TUNNEL_MAX[mo] != null && redsUsed >= RED_TUNNEL_MAX[mo]) redOk = false;
          // rappel vers la courbe guide RTE (interpolée au jour près) : en avance → seuil relevé, en retard → abaissé
          const guide = guideAt(d);
          if (guide != null) tr += 0.12 * (redsUsed - guide);
        }
        let col = 'BLUE';
        if (redOk && c > tr) col = 'RED';
        else if (al.includes('WHITE') && sw > 0 && c > th.white) col = 'WHITE';
        counts[d][col]++;
        if (col === 'RED') { sr--; redsUsed++; streak++; } else if (weekday(d) !== 0 && weekday(d) !== 6) streak = 0;
        if (col === 'WHITE') sw--;
      }
    }
  }
  return dates.filter((d) => nets[d].length).map((d) => {
    const n = counts[d].BLUE + counts[d].WHITE + counts[d].RED;
    const p = { BLUE: counts[d].BLUE / n, WHITE: counts[d].WHITE / n, RED: counts[d].RED / n };
    const color = ['BLUE', 'WHITE', 'RED'].reduce((a, b) => (p[b] > p[a] ? b : a), 'BLUE');
    const th = thresholds(d, remaining.WHITE + remaining.RED, remaining.RED);
    return {
      date: d, color, p,
      info: {
        net: Math.round(quantile(nets[d], 0.5)), netLo: Math.round(quantile(nets[d], 0.1)), netHi: Math.round(quantile(nets[d], 0.9)),
        cstd: Math.round(quantile(cs[d], 0.5) * 100) / 100, cstdLo: Math.round(quantile(cs[d], 0.1) * 100) / 100, cstdHi: Math.round(quantile(cs[d], 0.9) * 100) / 100,
        white: Math.round(th.white * 100) / 100, red: Math.round(th.red * 100) / 100, members: ensDays.members.length,
      },
    };
  });
}

/** Courbe guide des rouges cumulés, interpolée linéairement entre les fins de mois */
export function guideAt(d) {
  const y0 = +seasonOf(d).slice(0, 4), y1 = y0 + 1;
  const eom = (y, m) => `${y}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const pts = [[`${y0}-10-31`, 0], [eom(y0, 11), RED_GUIDE[11]], [eom(y0, 12), RED_GUIDE[12]], [eom(y1, 1), RED_GUIDE[1]], [eom(y1, 2), RED_GUIDE[2]], [eom(y1, 3), RED_GUIDE[3]]];
  for (let i = 1; i < pts.length; i++) {
    const [a, ga] = pts[i - 1], [b, gb] = pts[i];
    if (d > a && d <= b) return ga + (gb - ga) * (diffDays(a, d) / diffDays(a, b));
  }
  return null;
}

// ——— état glissant sur 365 jours ———
const ODRE = 'https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets';
async function odreDaily(dataset, from, to) {
  const q = new URLSearchParams({
    select: 'date, avg(consommation) as c, avg(eolien) as w, avg(solaire) as s',
    where: `date_heure >= date'${from}' and date_heure < date'${to}' and consommation is not null`,
    group_by: 'date', order_by: 'date', limit: '-1',
  });
  const r = await fetch(`${ODRE}/${dataset}/exports/json?${q}`, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`ODRE ${dataset} → HTTP ${r.status}`);
  return r.json();
}

/** Recalcule q40/q80 de la conso nette, q30 de la température France et les capacités éolien/solaire */
export async function refreshState(today) {
  const from = addDays(today, -366), to = today;
  const [a, b] = await Promise.all([
    odreDaily('eco2mix-national-cons-def', from, to).catch(() => []),
    odreDaily('eco2mix-national-tr', from, to),
  ]);
  const byDate = new Map();
  for (const r of [...a, ...b]) { const d = String(r.date).slice(0, 10); if (r.c != null && d < today && d >= addDays(today, -365)) byDate.set(d, r); }
  const rows = [...byDate.values()];
  if (rows.length < 300) throw new Error(`historique éCO2mix insuffisant (${rows.length} j)`);
  const net = rows.map((r) => r.c - (r.w || 0) - (r.s || 0));
  // température France : archive Open-Meteo (moyenne journalière pondérée des 12 villes)
  const T = M.sites.temp;
  const tEnd = addDays(today, -6);
  const j = await getJSON(`https://archive-api.open-meteo.com/v1/archive?latitude=${T.map((s) => s[1]).join(',')}&longitude=${T.map((s) => s[2]).join(',')}&start_date=${addDays(tEnd, -364)}&end_date=${tEnd}&daily=temperature_2m_mean&timezone=Europe%2FParis`);
  const locs = Array.isArray(j) ? j : [j];
  const wsum = T.reduce((s, x) => s + x[3], 0);
  const temps = locs[0].daily.time.map((_, i) => locs.reduce((s, l, k) => s + (l.daily.temperature_2m_mean[i] ?? NaN) * T[k][3], 0) / wsum);
  return {
    asOf: today,
    q40: quantile(net, 0.4), q80: quantile(net, 0.8), tq30: quantile(temps, 0.3),
    windCap: quantile(rows.map((r) => r.w), 0.98), solarCap: quantile(rows.map((r) => r.s), 0.98),
    days: rows.length,
  };
}

export const MODEL = M;
