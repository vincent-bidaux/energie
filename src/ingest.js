// Ingestion planifiée (cron) et construction de l'instantané servi par l'API.
import * as src from './sources.js';
import {
  CHAR, addDays, countsFromString, diffDays, parisNow, seasonEnd, seasonOf, seasonStart, seasonsUntil, seasonLength, LABEL,
} from './rules.js';
import { buildForecast, buildHistoryStats } from './forecast.js';
import { sendAlerts } from './alerts.js';
import { fetchEnsemble, ensembleToDays, simulate, refreshState, MODEL } from './model.js';

const now = () => Date.now();

export async function getMeta(env, key) {
  const r = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return r ? r.value : null;
}
export async function setMeta(env, key, value) {
  await env.DB.prepare('INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(key, typeof value === 'string' ? value : JSON.stringify(value), now()).run();
}
async function status(env, name, ok, extra = {}) {
  const prev = JSON.parse((await getMeta(env, `status:${name}`)) || '{}');
  const v = ok ? { ...prev, ok: true, at: now(), lastOk: now(), ...extra } : { ...prev, ok: false, at: now(), error: String(extra.error || '').slice(0, 200) };
  await setMeta(env, `status:${name}`, v);
}

async function upsertDays(env, rows, source) {
  if (!rows.length) return 0;
  const t = now();
  const stmts = rows.map((r) => env.DB.prepare(
    `INSERT INTO days (date, color, fallback, source, first_seen, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET color = excluded.color, fallback = excluded.fallback,
       source = CASE WHEN days.color = excluded.color THEN days.source ELSE excluded.source END,
       updated_at = excluded.updated_at`,
  ).bind(r.date, r.color, r.fallback ? 1 : 0, source, t, t));
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  return rows.length;
}

/** Couleurs du jour et du lendemain : RTE, puis Jour Tempo en repli */
export async function refreshOfficial(env) {
  try {
    const rows = await src.rteLight();
    if (!rows.length) throw new Error('réponse RTE vide');
    await upsertDays(env, rows, 'rte');
    await status(env, 'rte', true);
    return rows;
  } catch (e) {
    await status(env, 'rte', false, { error: e.message });
    try {
      const rows = await src.jourTempo();
      await upsertDays(env, rows, 'jourtempo');
      await status(env, 'jourtempo', true);
      return rows;
    } catch (e2) {
      await status(env, 'jourtempo', false, { error: e2.message });
      return [];
    }
  }
}

/** Saison complète depuis RTE (rattrapage / vérification) */
export async function refreshSeason(env, season) {
  const rows = await src.rteSeason(season);
  await upsertDays(env, rows, 'rte');
  return rows.length;
}

/** Historique complet depuis 2014-2015, une saison par appel pour rester sous les limites */
export async function backfill(env) {
  const current = seasonOf(parisNow().date);
  const done = JSON.parse((await getMeta(env, 'backfill')) || '[]');
  const todo = seasonsUntil(current).filter((s) => s !== current && !done.includes(s));
  for (const s of todo.slice(0, 4)) {
    try {
      const n = await refreshSeason(env, s);
      if (n >= 365) done.push(s);
    } catch (e) {
      await status(env, 'rte-history', false, { error: e.message });
      break;
    }
  }
  await setMeta(env, 'backfill', done);
  return { done: done.length, remaining: todo.length - Math.min(4, todo.length) };
}

export async function refreshPP(env) {
  try {
    const rows = await src.rtePP();
    const t = now();
    if (rows.length) {
      await env.DB.batch(rows.map((r) => env.DB.prepare(
        'INSERT INTO pp (date, is_pp, updated_at) VALUES (?, ?, ?) ON CONFLICT(date) DO UPDATE SET is_pp = excluded.is_pp, updated_at = excluded.updated_at',
      ).bind(r.date, r.isPp ? 1 : 0, t)));
    }
    await status(env, 'rte-pp', true, { count: rows.length });
  } catch (e) {
    await status(env, 'rte-pp', false, { error: e.message });
  }
}

export async function refreshForecasts(env) {
  const t = now();
  for (const [id, s] of Object.entries(src.FORECAST_SOURCES)) {
    try {
      if (s.own) continue;
      const rows = await s.fetch();
      await env.DB.prepare('DELETE FROM forecasts WHERE source = ?').bind(id).run();
      if (rows.length) {
        await env.DB.batch(rows.map((r) => env.DB.prepare(
          'INSERT INTO forecasts (source, date, color, p_blue, p_white, p_red, note, temp, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(id, r.date, r.color, r.p.BLUE, r.p.WHITE, r.p.RED, r.note, r.temp, t)));
      }
      await status(env, `fc:${id}`, true, { count: rows.length });
    } catch (e) {
      await status(env, `fc:${id}`, false, { error: e.message });
    }
  }
}

/** Notre modèle : état glissant (1×/jour) + ensemble ECMWF (toutes les 3 h) → probabilités J+1..J+15 */
export async function refreshOwnModel(env, { force = false } = {}) {
  const today = parisNow().date;
  const last = Number(await getMeta(env, 'model_run_at')) || 0;
  if (!force && now() - last < 3 * 36e5) return null;
  try {
    let state = JSON.parse((await getMeta(env, 'model_state')) || 'null');
    if (!state || state.asOf !== today) {
      try { state = await refreshState(today); await setMeta(env, 'model_state', state); await status(env, 'model-state', true, { days: state.days }); }
      catch (e) { await status(env, 'model-state', false, { error: e.message }); state = state || { ...MODEL.state, fallback: true }; }
    }
    const ens = ensembleToDays(await fetchEnsemble());
    const season = seasonOf(today);
    const { results } = await env.DB.prepare('SELECT date, color FROM days WHERE date >= ? AND date <= ?').bind(seasonStart(season), seasonEnd(season)).all();
    const known = Object.fromEntries(results.map((r) => [r.date, r.color]));
    const used = { WHITE: 0, RED: 0 };
    for (const c of Object.values(known)) if (used[c] != null) used[c]++;
    const dates = [];
    for (let i = 1; i <= 15; i++) { const d = addDays(today, i); if (!known[d] && ens.days.includes(d)) dates.push(d); }
    // jours consécutifs uniquement (les stocks avancent jour après jour)
    const run = [];
    for (const d of dates) { if (run.length && diffDays(run.at(-1), d) !== 1) break; run.push(d); }
    const rows = simulate({ dates: run, ensDays: ens, state, remaining: { WHITE: 43 - used.WHITE, RED: 22 - used.RED }, sigma: 1500 });
    const t = now();
    await env.DB.prepare("DELETE FROM forecasts WHERE source = 'tempo-maison'").run();
    if (rows.length) {
      await env.DB.batch(rows.map((r) => env.DB.prepare(
        'INSERT INTO forecasts (source, date, color, p_blue, p_white, p_red, note, temp, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind('tempo-maison', r.date, r.color, r.p.BLUE, r.p.WHITE, r.p.RED, JSON.stringify(r.info), null, t)));
    }
    await setMeta(env, 'model_run_at', String(t));
    await status(env, 'fc:tempo-maison', true, { count: rows.length, members: ens.members.length, state: state.asOf });
    return rows;
  } catch (e) {
    await status(env, 'fc:tempo-maison', false, { error: e.message });
    return null;
  }
}

function seasonString(season, map) {
  const start = seasonStart(season);
  const len = seasonLength(season);
  let s = '';
  for (let i = 0; i < len; i++) s += CHAR[map[addDays(start, i)]] || '-';
  return s.replace(/-+$/, '');
}

function seasonFacts(season, str) {
  const start = seasonStart(season);
  const f = { firstRed: null, lastRed: null, firstWhite: null, lastWhite: null, maxRedStreak: 0, maxWhiteStreak: 0 };
  let rs = 0, ws = 0;
  for (let i = 0; i < str.length; i++) {
    const d = addDays(start, i), ch = str[i];
    if (ch === 'R') { f.firstRed ||= d; f.lastRed = d; }
    if (ch === 'W') { f.firstWhite ||= d; f.lastWhite = d; }
    // séries en jours ouvrés : un week-end ne casse pas une série rouge
    const wd = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay();
    if (ch === 'R') rs++; else if (!(wd === 0 || wd === 6)) rs = 0;
    ws = ch === 'W' ? ws + 1 : 0;
    f.maxRedStreak = Math.max(f.maxRedStreak, rs);
    f.maxWhiteStreak = Math.max(f.maxWhiteStreak, ws);
  }
  return f;
}

/** Construit l'instantané JSON servi par /api/v1/app (lu en une seule ligne D1) */
export async function buildSnapshot(env) {
  const paris = parisNow();
  const today = paris.date;
  const current = seasonOf(today);
  const { results: dayRows } = await env.DB.prepare('SELECT date, color, fallback FROM days ORDER BY date').all();
  const map = {};
  const fallbacks = [];
  for (const r of dayRows) { map[r.date] = r.color; if (r.fallback) fallbacks.push(r.date); }

  const seasons = seasonsUntil(current).map((id) => {
    const str = seasonString(id, map);
    return { id, str, complete: str.length === seasonLength(id) && !str.includes('-'), counts: countsFromString(str, id), facts: seasonFacts(id, str) };
  }).filter((s) => s.str.length);

  const cur = seasons.find((s) => s.id === current) || { id: current, str: '', counts: countsFromString('', current) };

  const { results: ppRows } = await env.DB.prepare('SELECT date, is_pp FROM pp WHERE date >= ?').bind(addDays(today, -30)).all();
  const pp = Object.fromEntries(ppRows.map((r) => [r.date, !!r.is_pp]));

  const { results: fcRows } = await env.DB.prepare('SELECT * FROM forecasts WHERE date > ?').bind(today).all();
  const sources = {};
  for (const r of fcRows) {
    let info = null;
    if (r.source === 'tempo-maison' && r.note) { try { info = JSON.parse(r.note); } catch {} }
    (sources[r.source] ||= {})[r.date] = { color: r.color, p: { BLUE: r.p_blue, WHITE: r.p_white, RED: r.p_red }, note: info ? null : r.note, ...(info ? { info } : {}) };
  }
  const weights = Object.fromEntries(Object.entries(src.FORECAST_SOURCES).map(([k, v]) => [k, v.weight]));
  const stats = buildHistoryStats(seasons);
  const official = {};
  for (let i = 0; i <= 2; i++) { const d = addDays(today, i); if (map[d]) official[d] = map[d]; }
  const fc = buildForecast({ today, official, pp, sources, weights, stats, remaining: cur.counts.remaining, horizon: 15 });

  const statusRows = await env.DB.prepare("SELECT key, value FROM meta WHERE key LIKE 'status:%'").all();
  const st = Object.fromEntries(statusRows.results.map((r) => [r.key.slice(7), JSON.parse(r.value)]));

  const snap = {
    v: 1,
    generated_at: now(),
    season: current,
    seasons: seasons.map(({ id, str, complete, counts, facts }) => ({ id, str, complete, counts, facts })),
    official: Object.fromEntries(Object.entries(map).filter(([d]) => d >= addDays(today, -1))),
    fallbacks: fallbacks.filter((d) => d >= seasonStart(current)),
    pp,
    forecast: fc.days,
    trend: fc.trend,
    status: st,
    tomorrowPublishedAt: JSON.parse((await getMeta(env, 'published')) || '{}')[addDays(today, 1)] || null,
  };
  await setMeta(env, 'snapshot', JSON.stringify(snap));
  return snap;
}

/** Note l'heure à laquelle la couleur de demain est apparue (premier relevé) */
async function notePublication(env, rows, today) {
  const tomorrow = addDays(today, 1);
  if (!rows.some((r) => r.date === tomorrow)) return false;
  const pub = JSON.parse((await getMeta(env, 'published')) || '{}');
  if (pub[tomorrow]) return false;
  pub[tomorrow] = now();
  for (const k of Object.keys(pub)) if (diffDays(k, today) > 40) delete pub[k];
  await setMeta(env, 'published', pub);
  return true;
}

/** Journalise la prévision consensus de chaque jour (pour mesurer la fiabilité) */
async function logForecast(env, snap, today) {
  const stmts = snap.forecast.slice(0, 15).map((f) => env.DB.prepare(
    'INSERT OR IGNORE INTO forecast_log (date, horizon, color, p_blue, p_white, p_red, logged_on) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(f.date, diffDays(today, f.date), f.color, f.p.BLUE, f.p.WHITE, f.p.RED, today));
  if (stmts.length) await env.DB.batch(stmts);
}

/** Point d'entrée cron */
export async function run(env, { full = false } = {}) {
  const paris = parisNow();
  const today = paris.date;
  const tomorrow = addDays(today, 1);
  const known = await env.DB.prepare('SELECT date FROM days WHERE date IN (?, ?)').bind(today, tomorrow).all();
  const haveTomorrow = known.results.some((r) => r.date === tomorrow);
  const haveToday = known.results.some((r) => r.date === today);
  let changed = false;

  if (full || !haveTomorrow || !haveToday) {
    const rows = await refreshOfficial(env);
    changed = (await notePublication(env, rows, today)) || full;
  }
  if (full) {
    await refreshPP(env);
    await refreshForecasts(env);
    await refreshOwnModel(env);
    const lastSeason = await getMeta(env, 'seasonCheck');
    if (lastSeason !== today) {
      try { await refreshSeason(env, seasonOf(today)); await setMeta(env, 'seasonCheck', today); } catch (e) { await status(env, 'rte-history', false, { error: e.message }); }
    }
    await backfill(env);
  } else if (!haveTomorrow) {
    await refreshPP(env);
  }
  if (changed || full) {
    const snap = await buildSnapshot(env);
    if (full) await logForecast(env, snap, today);
    if (changed) await sendAlerts(env, snap, today).catch((e) => console.error('alerts', String(e)));
    return snap;
  }
  return null;
}

export const describe = (c) => LABEL[c] || c;
export { seasonEnd };
