// Météo journalière du lieu (Open-Meteo, CC BY 4.0) : archive (réanalyse ERA5) + prévisions récentes.
import { getMeta, setMeta } from '../ingest.js';
import { addDays, parisNow } from '../rules.js';
import { ensureSchema } from './schema.js';

const DAILY = 'temperature_2m_mean,temperature_2m_min,temperature_2m_max';

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'energie.abpq.cc' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  return r.json();
}

function rows(j) {
  const d = j?.daily;
  if (!d?.time) return [];
  return d.time.map((date, i) => ({
    date,
    tmin: d.temperature_2m_min?.[i] ?? null,
    tmax: d.temperature_2m_max?.[i] ?? null,
    tmean: d.temperature_2m_mean?.[i] ?? (d.temperature_2m_min?.[i] != null ? (d.temperature_2m_min[i] + d.temperature_2m_max[i]) / 2 : null),
  })).filter((r) => r.tmean != null);
}

async function save(env, list) {
  const t = Date.now();
  const st = list.map((r) => env.DB.prepare(
    `INSERT INTO e_weather (date, tmin, tmax, tmean, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET tmin = excluded.tmin, tmax = excluded.tmax, tmean = excluded.tmean, updated_at = excluded.updated_at`,
  ).bind(r.date, r.tmin, r.tmax, r.tmean, t));
  for (let i = 0; i < st.length; i += 80) await env.DB.batch(st.slice(i, i + 80));
  return list.length;
}

/** Complète l'historique météo depuis `since` et rafraîchit les 10 derniers jours + 7 jours de prévision */
export async function syncWeather(env, settings, { since, force = false } = {}) {
  await ensureSchema(env);
  const st = JSON.parse((await getMeta(env, 'e:weather')) || '{}');
  const loc = settings.location;
  const locKey = `${loc.lat},${loc.lon}`;
  if (st.loc !== locKey) { st.from = null; st.loc = locKey; }
  if (!force && st.at && Date.now() - st.at < 6 * 36e5 && (!since || (st.from && st.from <= since))) return { skipped: 'fresh' };
  const today = parisNow().date;
  const base = `latitude=${loc.lat}&longitude=${loc.lon}&daily=${DAILY}&timezone=Europe%2FParis`;
  let n = 0;
  try {
    const want = since || addDays(today, -3 * 365);
    if (!st.from || want < st.from) {
      const end = addDays(today, -6);
      const arch = await getJSON(`https://archive-api.open-meteo.com/v1/archive?${base}&start_date=${want}&end_date=${end}`);
      n += await save(env, rows(arch));
      st.from = want;
    }
    const recent = await getJSON(`https://api.open-meteo.com/v1/forecast?${base}&past_days=10&forecast_days=7`);
    n += await save(env, rows(recent));
    Object.assign(st, { ok: true, at: Date.now(), lastOk: Date.now(), error: null });
  } catch (e) {
    Object.assign(st, { ok: false, at: Date.now(), error: String(e?.message || e).slice(0, 160) });
  }
  await setMeta(env, 'e:weather', st);
  return { n, ok: st.ok, error: st.error };
}
