// Construction du jeu de données du tableau de bord (réel ou fictif).
import { getMeta, setMeta } from '../ingest.js';
import { addDays, diffDays, parisNow, weekday, isHoliday } from '../rules.js';
import { tariffAt } from '../tariffs.js';
import { ensureSchema } from './schema.js';
import { getSettings } from './settings.js';
import { tempoColors, fakeColorOf } from './tempo.js';
import { aboYear, gasPriceAt, KWH, PRICES_AS_OF } from './prices.js';
import { demoSource, demoCurve } from './demo.js';

const DEMO_FROM = '2023-09-01';
const r0 = (x) => (x == null ? null : Math.round(x));

// ——— Sources ———

export async function loadReal(env) {
  await ensureSchema(env);
  const [el, gs, wx] = await Promise.all([
    env.DB.prepare('SELECT date, wh, curve, pmax, pmax_at FROM e_elec ORDER BY date').all(),
    env.DB.prepare('SELECT date, kwh, m3, temp FROM e_gas ORDER BY date').all(),
    env.DB.prepare('SELECT date, tmin, tmax, tmean FROM e_weather ORDER BY date').all(),
  ]);
  const elec = new Map(), gas = new Map(), weather = new Map();
  for (const r of el.results) elec.set(r.date, { wh: r.wh, curve: r.curve ? JSON.parse(r.curve) : null, pmax: r.pmax, pmax_at: r.pmax_at });
  for (const r of gs.results) gas.set(r.date, { kwh: r.kwh, m3: r.m3, temp: r.temp });
  for (const r of wx.results) weather.set(r.date, { tmean: r.tmean, tmin: r.tmin, tmax: r.tmax });
  return { elec, gas, weather };
}

async function colorSource(env) {
  const t = await tempoColors(env);
  // Sans instantané Tempo (base vide), couleurs fictives pour l'aperçu
  const has = (t.snap?.seasons || []).length > 0;
  return { colorOf: has ? t.colorOf : fakeColorOf(), snap: t.snap };
}

// ——— Calculs ———

/** Période et journée Tempo d'un créneau de 30 min d'un jour civil */
export function slotInfo(date, i) {
  const h = i >> 1;
  if (h < 6) return { tempoDay: addDays(date, -1), period: 'HC' };
  return { tempoDay: date, period: h >= 22 ? 'HC' : 'HP' };
}
const price = (day, colorOf, period, tariff) => (tariff || tariffAt(day))[colorOf(day) || 'BLUE'][period];

/** Énergies HP/HC et coût d'une journée à partir de sa courbe (ou estimés à partir du total) */
export function dayEnergy(date, row, colorOf, hcShare, tariff) {
  const curve = row?.curve;
  if (curve && curve.some((x) => x != null)) {
    const sum = curve.reduce((a, b) => a + (b || 0), 0);
    const total = row.wh ?? sum;
    const k = sum > 0 ? total / sum : 1;
    let hp = 0, hcEarly = 0, hcLate = 0, cost = 0;
    for (let i = 0; i < 48; i++) {
      const wh = (curve[i] || 0) * k;
      const { tempoDay, period } = slotInfo(date, i);
      if (period === 'HP') hp += wh; else if (i < 12) hcEarly += wh; else hcLate += wh;
      cost += (wh / 1000) * price(tempoDay, colorOf, period, tariff);
    }
    const sorted = curve.filter((x) => x != null).sort((a, b) => a - b);
    return { total, hp, hcEarly, hcLate, cost, est: 0, base: sorted.length > 4 ? sorted[2] * 2 : null };
  }
  if (row?.wh == null) return null;
  const total = row.wh, hc = total * hcShare, hp = total - hc;
  const hcEarly = hc * 0.75, hcLate = hc * 0.25;
  const cost = (hp / 1000) * price(date, colorOf, 'HP', tariff) + (hcEarly / 1000) * price(addDays(date, -1), colorOf, 'HC', tariff) + (hcLate / 1000) * price(date, colorOf, 'HC', tariff);
  return { total, hp, hcEarly, hcLate, cost, est: 1, base: null };
}

export function build(src, { colorOf, snap, settings, today, demo = false, status = {} }) {
  const dates = [...src.elec.keys(), ...src.gas.keys()].sort();
  if (!dates.length) return null;
  const start = dates[0], end = dates.at(-1);
  const n = diffDays(start, end) + 1;

  // Part d'heures creuses par mois (jours avec courbe), pour estimer les jours sans courbe
  const share = Array.from({ length: 12 }, () => [0, 0]);
  for (const [d, row] of src.elec) {
    if (!row.curve) continue;
    const m = +d.slice(5, 7) - 1;
    let hc = 0, tot = 0;
    row.curve.forEach((x, i) => { tot += x || 0; if (i < 12 || i >= 44) hc += x || 0; });
    share[m][0] += hc; share[m][1] += tot;
  }
  const allHc = share.reduce((a, s) => a + s[0], 0), allTot = share.reduce((a, s) => a + s[1], 0);
  const hcShare = share.map((s) => (s[1] > 5000 ? s[0] / s[1] : allTot > 5000 ? allHc / allTot : 0.36));

  const A = { e: [], hp: [], hc: [], ec: [], est: [], b: [], pm: [], pmt: [], g: [], gc: [], t: [], col: '' };
  const simFrom = addDays(end, -364);
  const sim = { days: 0, hp: { BLUE: 0, WHITE: 0, RED: 0 }, hc: { BLUE: 0, WHITE: 0, RED: 0 }, total: 0, hcStd: 0 };
  const cur = tariffAt(today);
  for (let i = 0; i < n; i++) {
    const d = addDays(start, i);
    const row = src.elec.get(d);
    const en = dayEnergy(d, row, colorOf, hcShare[+d.slice(5, 7) - 1]);
    A.e.push(r0(en?.total)); A.hp.push(r0(en?.hp)); A.hc.push(en ? r0(en.hcEarly + en.hcLate) : null);
    A.ec.push(en ? Math.round(en.cost * 100) : null); A.est.push(en ? en.est : null); A.b.push(r0(en?.base));
    A.pm.push(row?.pmax ?? null); A.pmt.push(row?.pmax_at ?? null);
    const g = src.gas.get(d);
    A.g.push(g?.kwh != null ? Math.round(g.kwh * 1000) : null);
    A.gc.push(g?.kwh != null ? Math.round(g.kwh * gasPriceAt(settings, d).kwh * 100) : null);
    const w = src.weather.get(d);
    const t = w?.tmean ?? g?.temp ?? null;
    A.t.push(t == null ? null : Math.round(t * 10));
    const c = colorOf(d);
    A.col += c ? c[0] : '-';
    if (en && d >= simFrom) {
      sim.days++; sim.total += en.total;
      const c0 = colorOf(d) || 'BLUE', cPrev = colorOf(addDays(d, -1)) || 'BLUE';
      sim.hp[c0] += en.hp; sim.hc[cPrev] += en.hcEarly; sim.hc[c0] += en.hcLate;
      sim.hcStd += en.hcEarly + en.hcLate;
    }
  }

  // Simulation des trois options sur les 365 derniers jours, aux prix en vigueur
  const kva = settings.kva;
  let simulation = null;
  if (sim.days >= 300) {
    const k = 365 / sim.days;
    const tempoE = ['BLUE', 'WHITE', 'RED'].reduce((a, c) => a + (sim.hp[c] * cur[c].HP + sim.hc[c] * cur[c].HC) / 1000, 0) * k;
    const baseE = (sim.total / 1000) * KWH.BASE(kva) * k;
    const hphcE = (((sim.total - sim.hcStd) / 1000) * KWH.HPHC.HP + (sim.hcStd / 1000) * KWH.HPHC.HC) * k;
    simulation = {
      days: sim.days, kwh: Math.round((sim.total / 1000) * k), pricesAsOf: PRICES_AS_OF, kva,
      options: [
        { id: 'TEMPO', label: 'Tempo', energy: Math.round(tempoE), abo: aboYear('TEMPO', kva), total: Math.round(tempoE + aboYear('TEMPO', kva)) },
        { id: 'HPHC', label: 'Heures creuses', energy: Math.round(hphcE), abo: aboYear('HPHC', kva), total: Math.round(hphcE + aboYear('HPHC', kva)) },
        { id: 'BASE', label: 'Base', energy: Math.round(baseE), abo: aboYear('BASE', kva), total: Math.round(baseE + aboYear('BASE', kva)) },
      ],
    };
  }

  // Dernières courbes disponibles (affichage immédiat)
  const recent = [];
  for (let d = end; d >= addDays(end, -6) && recent.length < 3; d = addDays(d, -1)) {
    const c = src.elec.get(d)?.curve;
    if (c) recent.push({ date: d, curve: c, color: colorOf(d), prevColor: colorOf(addDays(d, -1)) });
  }

  // Bloc Tempo (aujourd'hui / demain / prix)
  const tomorrow = addDays(today, 1);
  const fc = (snap?.forecast || []).find((f) => f.date === tomorrow);
  const tempo = {
    today: { date: today, color: colorOf(today) },
    tomorrow: { date: tomorrow, color: colorOf(tomorrow), forecast: !colorOf(tomorrow) && fc ? { color: fc.color, p: fc.p } : null },
    prices: cur,
  };

  return {
    v: 1, demo, generated_at: new Date().toISOString(), today, start, end,
    lastElec: [...src.elec.keys()].sort().at(-1) || null,
    lastGas: [...src.gas.keys()].sort().at(-1) || null,
    days: A,
    recent, tempo, simulation,
    abo: { elec: aboYear('TEMPO', kva), gas: settings.gas },
    settings: { kva, djuBase: settings.djuBase, location: settings.location, gas: settings.gas, heatingFrom: settings.heatingFrom },
    status,
  };
}

// ——— Points d'entrée ———

export async function statusBlock(env) {
  const [l, g, w] = await Promise.all(['e:linky', 'e:gas', 'e:weather'].map((k) => getMeta(env, k)));
  const pick = (s, keys) => { const o = JSON.parse(s || '{}'); return Object.fromEntries(keys.map((k) => [k, o[k] ?? null])); };
  return {
    linky: pick(l, ['ok', 'at', 'lastOk', 'error', 'authError', 'lastDaily', 'lastCurve', 'dailyFrom', 'curveFrom', 'dailyDone', 'curveDone', 'prm', 'expires']),
    gas: pick(g, ['ok', 'at', 'lastOk', 'error', 'last', 'source']),
    weather: pick(w, ['ok', 'at', 'lastOk', 'error', 'from']),
  };
}

/** Recalcule et stocke l'instantané réel */
export async function rebuild(env) {
  const settings = await getSettings(env);
  const { colorOf, snap } = await colorSource(env);
  const src = await loadReal(env);
  const today = parisNow().date;
  const data = build(src, { colorOf, snap, settings, today, status: await statusBlock(env) });
  await setMeta(env, 'e:dashboard', data ? JSON.stringify(data) : '');
  return data;
}

export async function realDashboard(env) {
  const s = await getMeta(env, 'e:dashboard');
  if (s) return JSON.parse(s);
  return rebuild(env);
}

let demoCache = null;
export async function demoDashboard(env) {
  const today = parisNow().date;
  if (demoCache?.today === today && Date.now() - demoCache.at < 36e5) return demoCache.data;
  const settings = await getSettings(env);
  const { colorOf, snap } = await colorSource(env);
  let weather = null;
  try { weather = (await loadReal(env)).weather; } catch { weather = null; }
  const src = demoSource({ from: DEMO_FROM, to: addDays(today, -1), colorOf, weather: weather?.size ? weather : null });
  const data = build(src, { colorOf, snap, settings, today, demo: true, status: {} });
  demoCache = { today, at: Date.now(), data };
  return data;
}

/** Courbes de charge de plusieurs jours (vue Jour/Semaine) */
export async function curves(env, { from, days, demo }) {
  const { colorOf } = await colorSource(env);
  const to = addDays(from, days - 1);
  const out = [];
  if (demo) {
    for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, curve: d < parisNow().date ? demoCurve(d, colorOf) : null, color: colorOf(d), prevColor: colorOf(addDays(d, -1)) });
    return out;
  }
  await ensureSchema(env);
  const rs = await env.DB.prepare('SELECT date, curve FROM e_elec WHERE date >= ? AND date <= ? ORDER BY date').bind(from, to).all();
  const m = new Map(rs.results.map((r) => [r.date, r.curve ? JSON.parse(r.curve) : null]));
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, curve: m.get(d) || null, color: colorOf(d), prevColor: colorOf(addDays(d, -1)) });
  return out;
}

/** Journée type moyenne (W par créneau de 30 min) sur une période, semaine / week-end */
export async function profile(env, { from, to, demo }) {
  const { colorOf } = await colorSource(env);
  const acc = { all: [new Array(48).fill(0), 0], wk: [new Array(48).fill(0), 0], we: [new Array(48).fill(0), 0] };
  const add = (d, c) => {
    if (!c) return;
    const k = weekday(d) === 0 || weekday(d) === 6 || isHoliday(d) ? 'we' : 'wk';
    for (const key of ['all', k]) { c.forEach((x, i) => { acc[key][0][i] += x || 0; }); acc[key][1]++; }
  };
  const today = parisNow().date;
  if (demo) {
    for (let d = from; d <= to && d < today; d = addDays(d, 1)) add(d, demoCurve(d, colorOf));
  } else {
    await ensureSchema(env);
    const rs = await env.DB.prepare('SELECT date, curve FROM e_elec WHERE date >= ? AND date <= ? AND curve IS NOT NULL').bind(from, to).all();
    for (const r of rs.results) add(r.date, JSON.parse(r.curve));
  }
  const fin = ([a, n]) => (n ? a.map((x) => Math.round((x / n) * 2)) : null); // Wh/30 min → W moyens
  return { from, to, days: acc.all[1], all: fin(acc.all), wk: fin(acc.wk), we: fin(acc.we) };
}
