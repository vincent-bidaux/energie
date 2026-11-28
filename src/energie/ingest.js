// Import de données poussées depuis l'extérieur (script Gazpar, Raspberry Pi, import manuel).
// POST /api/energie/ingest  (Authorization: Bearer INGEST_TOKEN)
// Corps accepté :
//   { gas: [{ date, kwh, m3?, conv?, temp?, kind? }] }
//   { pygazpar: [lignes « daily » de pygazpar] }
//   { elec: [{ date, wh?, curve?: [48 Wh], pmax?, pmax_at? }] }
import { ensureSchema } from './schema.js';
import { getMeta, setMeta } from '../ingest.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function isoDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  if (ISO.test(s.slice(0, 10))) return s.slice(0, 10);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function fromPygazpar(list) {
  return (list || []).map((r) => ({
    date: isoDate(r.start_date || r.time_period),
    kwh: num(r.energy_kwh),
    m3: num(r.volume_m3),
    conv: num(r['converter_factor_kwh/m3']),
    temp: num(r.temperature_degC),
    kind: r.type ? String(r.type).slice(0, 20) : null,
  })).filter((r) => r.date && r.kwh != null);
}

export async function saveGas(env, rows, src = 'gazpar') {
  await ensureSchema(env);
  const t = Date.now();
  const st = rows.map((r) => env.DB.prepare(
    `INSERT INTO e_gas (date, kwh, m3, conv, temp, kind, src, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET kwh = excluded.kwh, m3 = COALESCE(excluded.m3, e_gas.m3), conv = COALESCE(excluded.conv, e_gas.conv),
       temp = COALESCE(excluded.temp, e_gas.temp), kind = excluded.kind, src = excluded.src, updated_at = excluded.updated_at`,
  ).bind(r.date, r.kwh, r.m3 ?? null, r.conv ?? null, r.temp ?? null, r.kind ?? null, src, t));
  for (let i = 0; i < st.length; i += 80) await env.DB.batch(st.slice(i, i + 80));
  return rows.length;
}

async function saveElec(env, rows) {
  await ensureSchema(env);
  const t = Date.now();
  const st = rows.map((r) => env.DB.prepare(
    `INSERT INTO e_elec (date, wh, curve, pmax, pmax_at, src, updated_at) VALUES (?, ?, ?, ?, ?, 'import', ?)
     ON CONFLICT(date) DO UPDATE SET wh = COALESCE(excluded.wh, e_elec.wh), curve = COALESCE(excluded.curve, e_elec.curve),
       pmax = COALESCE(excluded.pmax, e_elec.pmax), pmax_at = COALESCE(excluded.pmax_at, e_elec.pmax_at), updated_at = excluded.updated_at`,
  ).bind(r.date, r.wh, r.curve, r.pmax, r.pmax_at, t));
  for (let i = 0; i < st.length; i += 80) await env.DB.batch(st.slice(i, i + 80));
  return rows.length;
}

export async function ingest(env, body) {
  const out = { gas: 0, elec: 0 };
  let gas = [];
  if (Array.isArray(body?.pygazpar)) gas = fromPygazpar(body.pygazpar);
  if (Array.isArray(body?.gas)) {
    gas = gas.concat(body.gas.map((r) => ({
      date: isoDate(r.date), kwh: num(r.kwh), m3: num(r.m3), conv: num(r.conv), temp: num(r.temp), kind: r.kind ? String(r.kind).slice(0, 20) : null,
    })).filter((r) => r.date && r.kwh != null));
  }
  gas = gas.filter((r) => r.kwh >= 0 && r.kwh < 2000).slice(0, 5000);
  if (gas.length) out.gas = await saveGas(env, gas, body?.source ? String(body.source).slice(0, 20) : 'gazpar');
  if (Array.isArray(body?.elec)) {
    const elec = body.elec.slice(0, 5000).map((r) => {
      const curve = Array.isArray(r.curve) && r.curve.length === 48 ? JSON.stringify(r.curve.map((x) => (x == null ? null : Math.round(Number(x))))) : null;
      return { date: isoDate(r.date), wh: num(r.wh) != null ? Math.round(num(r.wh)) : null, curve, pmax: num(r.pmax), pmax_at: r.pmax_at ? String(r.pmax_at).slice(0, 5) : null };
    }).filter((r) => r.date);
    if (elec.length) out.elec = await saveElec(env, elec);
  }
  if (out.gas) {
    const st = JSON.parse((await getMeta(env, 'e:gas')) || '{}');
    const last = gas.map((r) => r.date).sort().at(-1);
    Object.assign(st, { ok: true, at: Date.now(), lastOk: Date.now(), last: st.last > last ? st.last : last, count: out.gas, source: body?.source || 'gazpar', error: null });
    await setMeta(env, 'e:gas', st);
  }
  if (body?.error) {
    const st = JSON.parse((await getMeta(env, 'e:gas')) || '{}');
    Object.assign(st, { ok: false, at: Date.now(), error: String(body.error).slice(0, 200) });
    await setMeta(env, 'e:gas', st);
  }
  return out;
}
