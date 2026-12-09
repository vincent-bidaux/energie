// Énergie — tableau de bord Linky + Gazpar + Tempo. Vanilla JS, sans build.
import {
  addDays, diffDays, weekday, monthKey, addMonths, monthEnd, daysInMonth, weekStart, isWeekend, parisToday, heatingSeason,
  num, kwh, eur, pct, temp, watts, esc, monthName, monthShort, dayShort, cap, fmtDate, fmtShort, fmtMonth, relDay, hhmm, slotLabel,
  MONTH_LETTERS, Series, costElec, costGas, delta, linreg, dju,
} from './util.js';
import { chart, drawCharts, resetCharts, hbars } from './charts.js';
import { ICON, ic, COLOR_LABEL, COLOR_VAR, dot, pill, chip, metric, stat, seg, pnav, legend } from './ui.js';

const view = document.getElementById('view');
const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privé */ } } };

const state = {
  D: null, S: null, error: null, user: null,
  forceDemo: LS.get('en_demo', false),
  screenKey: LS.get('en_screen_key', null),
  curves: new Map(), profiles: new Map(), pending: new Set(),
  elec: { mode: 'day', anchor: null },
  gas: { mode: 'month', anchor: null },
  cmp: { metric: 'elec', mode: 'month' },
  auth: { step: 'email', email: '' },
  settings: null, busy: false,
};

// ——— Réseau ———
async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (state.screenKey) headers['x-energie-key'] = state.screenKey;
  const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
async function loadDashboard() {
  try {
    const D = await api(`/api/energie/dashboard${state.forceDemo ? '?demo=1' : ''}`);
    state.D = D; state.S = new Series(D); state.error = null; state.loadedAt = Date.now();
    state.curves.clear(); state.profiles.clear();
    if (!state.elec.anchor || !state.S.has(state.elec.anchor)) state.elec.anchor = state.S.last('e') || D.end;
    if (!state.gas.anchor || !state.S.has(state.gas.anchor)) state.gas.anchor = state.S.last('g') || D.end;
  } catch (e) { state.error = e; }
  render();
}
const demoQ = () => (state.D?.demo ? '&demo=1' : '');
function needCurves(from, days) {
  const key = `${from}|${days}|${state.D?.demo ? 1 : 0}`;
  if (state.curves.has(key)) return state.curves.get(key);
  if (!state.pending.has(key)) {
    state.pending.add(key);
    api(`/api/energie/curves?from=${from}&days=${days}${demoQ()}`).then((r) => {
      state.curves.set(key, new Map(r.days.map((d) => [d.date, d])));
    }).catch(() => state.curves.set(key, new Map())).finally(() => { state.pending.delete(key); render(); });
  }
  return null;
}
function needProfile(from, to) {
  const key = `${from}|${to}|${state.D?.demo ? 1 : 0}`;
  if (state.profiles.has(key)) return state.profiles.get(key);
  if (!state.pending.has(key)) {
    state.pending.add(key);
    api(`/api/energie/profile?from=${from}&to=${to}${demoQ()}`).then((r) => state.profiles.set(key, r))
      .catch(() => state.profiles.set(key, { days: 0 })).finally(() => { state.pending.delete(key); render(); });
  }
  return null;
}

// ——— Aides de calcul ———
const lastYear = (iso) => { const y = +iso.slice(0, 4) - 1; const md = iso.slice(5) === '02-29' ? '02-28' : iso.slice(5); return `${y}-${md}`; };
const minD = (a, b) => (a < b ? a : b), maxD = (a, b) => (a > b ? a : b);
/** Moyenne des 4 mêmes jours de semaine précédents */
function habit(S, key, date) {
  const v = [7, 14, 21, 28].map((k) => S.get(key, addDays(date, -k))).filter((x) => x != null);
  return v.length >= 2 ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
/** Modèle gaz : kWh = a + b·DJU, ajusté sur les 2 dernières années */
function gasModel(S, base, until) {
  const pts = [];
  for (let d = addDays(until, -730); d <= until; d = addDays(d, 1)) {
    const g = S.get('g', d), t = S.get('t', d);
    if (g != null && t != null) pts.push([dju(t, base), g]);
  }
  return linreg(pts);
}
const tempoSeasonStart = (iso) => (+iso.slice(5, 7) >= 9 ? `${iso.slice(0, 4)}-09-01` : `${+iso.slice(0, 4) - 1}-09-01`);
const sumOr = (r) => r.sum;
const tipDay = (date, html) => `<span class="c-sub">${cap(fmtDate(date, { year: true }))}</span>${html}`;

// ——— Rendu ———
const routes = {
  '': viewSummary, electricite: viewElec, gaz: viewGas, comparer: viewCompare, reglages: viewSettings, ecran: viewScreen,
};
function route() { return location.hash.replace(/^#\/?/, '').split('?')[0]; }

let lastRoute = null;
function render() {
  const r = route();
  const fn = routes[r] || viewSummary;
  document.body.classList.toggle('screen', r === 'ecran');
  document.querySelectorAll('[data-tab]').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === r ? 'page' : 'false'));
  resetCharts();
  let html;
  if (state.error && !state.D) html = errorView();
  else if (!state.D) html = loadingView();
  else html = fn();
  const scroll = r === lastRoute ? window.scrollY : 0;
  view.innerHTML = html;
  if (r !== lastRoute) { window.scrollTo(0, 0); view.firstElementChild?.classList.add('fade-in'); }
  else window.scrollTo(0, scroll);
  lastRoute = r;
  drawCharts(view);
  footer();
  if (r === 'ecran') screenTick();
}
function footer() {
  const f = document.getElementById('side-foot');
  if (!f || !state.D) return;
  f.innerHTML = state.D.demo ? 'Données fictives (aperçu)' : `Mis à jour ${hhmm(Date.parse(state.D.generated_at))}`;
}
const loadingView = () => `<header class="large-title"><div><h1>Énergie</h1></div></header><div class="grid g3"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`;
const errorView = () => `<header class="large-title"><div><h1>Énergie</h1></div></header><div class="card empty">Impossible de charger les données.<div class="spacer"></div><button class="btn-s" data-act="reload">Réessayer</button></div>`;

function header(title, sub = '', actions = '') {
  return `<header class="large-title"><div>${sub ? `<div class="eyebrow">${sub}</div>` : ''}<h1>${title}</h1></div><div class="hdr-actions">${actions}</div></header>`;
}
function demoBanner() {
  const D = state.D;
  if (!D.demo) return '';
  const r = D.access?.reason;
  const why = {
    anonymous: 'Connectez-vous avec l’adresse du propriétaire pour voir vos vraies données.',
    not_owner: `Le compte ${esc(D.access?.email || '')} n’est pas autorisé à voir les données réelles.`,
    no_owner: 'Le tableau de bord ne sait pas encore à quelle adresse email montrer les vraies données (secret DASHBOARD_EMAILS à ajouter sur Cloudflare).',
    no_data: 'Vos compteurs ne sont pas encore branchés : collez votre jeton Linky et lancez le script Gazpar.',
    demo_requested: 'Vous avez choisi d’afficher l’aperçu.',
  }[r] || '';
  return `<div class="banner"><div class="t"><b>Aperçu avec des données fictives</b>${why}</div><a class="btn-s ghost" href="#/reglages">${r === 'demo_requested' ? 'Réglages' : 'Configurer'}</a></div>`;
}

// ——— Résumé ———
function viewSummary() {
  const D = state.D, S = state.S;
  const today = parisToday().date;
  const le = S.last('e'), lg = S.last('g');
  const cards = [];

  // Électricité, dernier jour connu
  if (le) {
    const v = S.get('e', le), c = S.get('ec', le), h = habit(S, 'e', le);
    const rc = D.recent.find((x) => x.date === le);
    const curve = rc ? rc.curve.map((x) => (x == null ? null : x * 2)) : null;
    cards.push(`<a class="card" href="#/electricite" data-elec-day="${le}">
      <div class="card-h"><span class="card-t elec">${ic('elec', 'bolt')}Électricité</span><span class="when">${cap(relDay(le, today))} ${dot(S.color(le))}<span class="chev">›</span></span></div>
      ${metric(kwh(v), 'kWh', { alt: eur(c) })}
      <div class="subline">${chip(delta(v, h), { label: 'vs habitude' })}${S.get('pm', le) ? `<span>pic ${watts(S.get('pm', le))}${D.days.pmt[S.i(le)] ? ` à ${D.days.pmt[S.i(le)]}` : ''}</span>` : ''}</div>
      ${curve ? chart({ type: 'bars', n: 48, values: curve, height: 92, bare: true, colors: (i) => (i < 12 || i >= 44 ? 'var(--elec-2)' : null), strip: null }) : ''}
    </a>`);
  }
  // Gaz
  if (lg) {
    const v = S.get('g', lg), c = S.get('gc', lg), t = S.get('t', lg);
    const mdl = gasModel(S, D.settings.djuBase, addDays(lg, -1));
    const exp = mdl && t != null ? Math.max(0.5, mdl.a + mdl.b * dju(t, D.settings.djuBase)) : null;
    const last14 = S.values('g', addDays(lg, -13), lg);
    cards.push(`<a class="card" href="#/gaz">
      <div class="card-h"><span class="card-t gas">${ic('gas', 'flame')}Gaz</span><span class="when">${cap(relDay(lg, today))}<span class="chev">›</span></span></div>
      ${metric(kwh(v), 'kWh', { alt: eur(c) })}
      <div class="subline">${chip(delta(v, exp), { label: 'vs attendu' })}${t != null ? `<span>${temp(t)} · ${num(dju(t, D.settings.djuBase), 1)} DJU</span>` : ''}</div>
      ${chart({ type: 'bars', n: 14, values: last14, height: 92, bare: true, cls: 'gas', colors: (i) => (i === 13 ? null : 'var(--gas-2)') })}
    </a>`);
  }
  cards.push(tempoCard());

  // 30 derniers jours
  if (le || lg) {
    const end = maxD(le || '', lg || '');
    const from = addDays(end, -29);
    const ev = S.values('e', from, end), gv = S.values('g', from, end);
    const tip = (i) => { const d = addDays(from, i); return tipDay(d, `<b>${kwh(ev[i])} kWh ${dot(S.color(d))}</b>${gv[i] != null ? `<span class="c-sub">Gaz ${kwh(gv[i])} kWh</span>` : ''}`); };
    const ticks = [[0, fmtShort(from)], [14, fmtShort(addDays(from, 14))], [29, fmtShort(end)]];
    cards.push(`<div class="card span2">
      <div class="card-h"><span class="card-t">${ic('money', 'calendar')}30 derniers jours</span><span class="when">${[le ? `${kwh(S.sum('e', from, end).sum)} kWh élec` : '', lg ? `${kwh(S.sum('g', from, end).sum)} kWh gaz` : ''].filter(Boolean).join(' · ')}</span></div>
      ${le ? chart({ type: 'bars', n: 30, values: ev, height: 150, ticks, strip: (i) => S.color(addDays(from, i)), tip, yFmt: (v) => num(v) }) : ''}
      ${lg ? chart({ type: 'bars', n: 30, values: gv, height: le ? 110 : 150, cls: 'gas', ticks, tip, y2: { values: S.values('t', from, end), color: 'var(--temp)' } }) : ''}
      ${legend([...(le ? [['var(--elec)', 'Électricité (kWh)']] : []), ...(lg ? [['var(--gas)', 'Gaz (kWh)'], ['var(--temp)', 'Température', true]] : [])])}
    </div>`);
  }
  cards.push(monthCard());
  cards.push(yearCard());
  cards.push(tempoSeasonCard());
  cards.push(simCard());
  cards.push(baseLoadCard());
  cards.push(powerCard());
  cards.push(winterCard());

  const ecranBtn = `<a class="icon-btn" href="#/ecran" title="Mode écran" aria-label="Mode écran">${ICON.screen}</a>`;
  return `<section>${header('Résumé', cap(fmtDate(today, { year: false })), ecranBtn)}${demoBanner()}<div class="grid g3">${cards.filter(Boolean).join('')}</div></section>`;
}

function tempoCard() {
  const T = state.D.tempo;
  if (!T) return '';
  const now = parisToday();
  const active = now.hour < 6 ? addDays(now.date, -1) : now.date;
  const period = now.hour >= 6 && now.hour < 22 ? 'HP' : 'HC';
  const activeColor = active === T.today.date ? T.today.color : state.S.color(active);
  const priceNow = activeColor && T.prices[activeColor] ? T.prices[activeColor][period] : null;
  const tm = T.tomorrow;
  const tmLabel = tm.color ? COLOR_LABEL[tm.color] : tm.forecast ? `${COLOR_LABEL[tm.forecast.color]} (prévision)` : 'pas encore publié';
  return `<a class="card" href="/tempo/">
    <div class="card-h"><span class="card-t">${ic('tempo', 'spark')}Tempo</span><span class="when">${period === 'HP' ? 'Heures pleines' : 'Heures creuses'}<span class="chev">›</span></span></div>
    <div class="rows">
      <div class="row"><span class="k">Aujourd’hui</span><span class="x">${pill(T.today.color, T.today.color ? COLOR_LABEL[T.today.color] : '—')}</span></div>
      <div class="row"><span class="k">Demain</span><span class="x">${pill(tm.color || tm.forecast?.color, tmLabel)}</span></div>
    </div>
    <div class="spacer"></div>
    ${metric(priceNow != null ? num(priceNow, 4) : '—', '€/kWh', { size: 'sm' })}
    <div class="subline">Prix en cours · ${period === 'HP' ? 'jusqu’à 22 h' : 'jusqu’à 6 h'}</div>
  </a>`;
}

function monthCard() {
  const S = state.S;
  const le = S.last('e'), lg = S.last('g');
  const ref = maxD(le || '', lg || '');
  if (!ref) return '';
  const ym = monthKey(ref);
  const from = `${ym}-01`;
  const row = (key, last, cost, label, color) => {
    if (!last || monthKey(last) < ym) return '';
    const to = last;
    const cur = S.sum(key, from, to).sum;
    const prev = S.sum(key, lastYear(from), lastYear(to)).sum;
    const elapsed = diffDays(from, to) + 1, total = daysInMonth(ym);
    const proj = cur != null ? (cur / elapsed) * total : null;
    const prevFull = S.sum(key, lastYear(from), lastYear(monthEnd(ym))).sum;
    const mx = Math.max(proj || 0, prevFull || 0, 1e-9);
    return `<div class="row"><span class="k" style="color:${color};font-weight:600">${label}</span><span class="x">${kwh(cur)} kWh ${chip(delta(cur, prev))}</span>
      <div class="y bar-pair"><div class="bp"><i style="width:${(100 * (cur || 0)) / mx}%;background:${color}"></i></div><div class="bp"><i style="width:${(100 * (prevFull || 0)) / mx}%;background:var(--label-3)"></i></div></div>
      <div class="y subline"><span>${eur(cost(S, from, to))} · fin de mois estimée ${kwh(proj)} kWh</span>${prevFull ? `<span>${ym.slice(0, 4) - 1} : ${kwh(prevFull)} kWh</span>` : ''}</div></div>`;
  };
  return `<div class="card">
    <div class="card-h"><span class="card-t">${ic('money', 'calendar')}${cap(fmtMonth(ym, false))}</span><span class="when">au ${fmtShort(ref)}, vs ${ym.slice(0, 4) - 1}</span></div>
    <div class="rows">${row('e', le, costElec, 'Électricité', 'var(--elec)')}${row('g', lg, costGas, 'Gaz', 'var(--gas)')}</div>
  </div>`;
}

function yearCard() {
  const S = state.S;
  const le = S.last('e'), lg = S.last('g');
  if (!le && !lg) return '';
  const pe = (key, last, cost) => {
    if (!last) return null;
    const from = addDays(last, -364), pf = addDays(from, -365), pt = addDays(last, -365);
    const n = S.sum(key, from, last), p = S.sum(key, pf, pt);
    return { kwh: n.sum, prev: p.n > 300 ? p.sum : null, cost: cost(S, from, last), prevCost: p.n > 300 ? cost(S, pf, pt) : null, full: n.n > 330 };
  };
  const e = pe('e', le, costElec), g = pe('g', lg, costGas);
  const total = (e?.cost || 0) + (g?.cost || 0);
  const prevTotal = e?.prevCost != null || g?.prevCost != null ? (e?.prevCost || 0) + (g?.prevCost || 0) : null;
  return `<div class="card">
    <div class="card-h"><span class="card-t money">${ic('money', 'euro')}12 derniers mois</span><span class="when">abo. inclus</span></div>
    ${metric(eur(total, 0), '', { alt: chip(delta(total, prevTotal)) })}
    <div class="stats">
      ${e ? stat('Électricité', kwh(e.kwh), 'kWh', `${eur(e.cost, 0)} ${chip(delta(e.kwh, e.prev))}`) : ''}
      ${g ? stat('Gaz', kwh(g.kwh), 'kWh', `${eur(g.cost, 0)} ${chip(delta(g.kwh, g.prev))}`) : ''}
    </div>
    ${!(e || g)?.full ? '<div class="foot">Moins d’un an de données : total partiel.</div>' : ''}
  </div>`;
}

function tempoSeasonCard() {
  const S = state.S;
  const le = S.last('e');
  if (!le) return '';
  const from = tempoSeasonStart(le);
  const by = { BLUE: [0, 0, 0], WHITE: [0, 0, 0], RED: [0, 0, 0] };
  let blueWinter = [0, 0];
  for (let d = from; d <= le; d = addDays(d, 1)) {
    const c = S.color(d), hp = S.get('hp', d);
    if (!c || hp == null) continue;
    if (weekday(d) === 0) continue; // dimanches toujours bleus : on compare les jours ouvrés/samedis
    by[c][0] += hp; by[c][1]++; by[c][2] += S.get('ec', d) || 0;
    const m = +d.slice(5, 7);
    if (c === 'BLUE' && (m >= 11 || m <= 3) && weekday(d) !== 6) { blueWinter[0] += hp; blueWinter[1]++; }
  }
  const avg = (c) => (by[c][1] ? by[c][0] / by[c][1] : null);
  const ref = blueWinter[1] >= 5 ? blueWinter[0] / blueWinter[1] : avg('BLUE');
  const eff = by.RED[1] && ref ? 1 - avg('RED') / ref : null;
  return `<a class="card" href="#/electricite">
    <div class="card-h"><span class="card-t">${ic('tempo', 'spark')}Tempo ${from.slice(0, 4)}-${String(+from.slice(0, 4) + 1).slice(2)}</span><span class="when">heures pleines / jour</span></div>
    ${hbars(['BLUE', 'WHITE', 'RED'].map((c) => ({ label: `${dot(c)} ${COLOR_LABEL[c]} <span class="c-sub">${by[c][1]} j</span>`, value: avg(c), color: COLOR_VAR[c] })), (v) => `${kwh(v)} kWh`)}
    <div class="subline" style="margin-top:10px">${eff != null ? `<span>Effacement les jours rouges : <b style="color:var(--down)">${pct(eff).replace('+', '')}</b></span>` : '<span>Pas encore de jour rouge cette saison</span>'}${by.RED[1] ? `<span>${eur(by.RED[2])} sur ${by.RED[1]} jour${by.RED[1] > 1 ? 's' : ''} rouge${by.RED[1] > 1 ? 's' : ''}</span>` : ''}</div>
  </a>`;
}

function simCard() {
  const sim = state.D.simulation;
  if (!sim) return '';
  const opts = [...sim.options].sort((a, b) => a.total - b.total);
  const best = opts[0], tempo = sim.options.find((o) => o.id === 'TEMPO');
  const worst = opts.at(-1);
  return `<div class="card">
    <div class="card-h"><span class="card-t money">${ic('money', 'euro')}Quelle option ?</span><span class="when">${num(sim.kwh)} kWh/an · ${sim.kva} kVA</span></div>
    ${hbars(sim.options.map((o) => ({ label: o.label, value: o.total, current: o.id === best.id })), (v) => eur(v, 0))}
    <div class="foot">${best.id === 'TEMPO' ? `Tempo vous fait économiser <b>${eur(worst.total - tempo.total, 0)}</b> par an face à ${worst.label}.` : `${best.label} serait moins cher de ${eur(tempo.total - best.total, 0)} par an.`} Votre consommation des 12 derniers mois, aux prix en vigueur (abonnement compris).</div>
  </div>`;
}

function baseLoadCard() {
  const S = state.S, D = state.D;
  const le = S.last('b');
  if (!le) return '';
  const from = addDays(le, -29);
  const w = S.median('b', from, le);
  const prev = S.median('b', lastYear(from), lastYear(le));
  const yearKwh = w != null ? (w * 8760) / 1000 : null;
  const e12 = S.sum('e', addDays(le, -364), le).sum, c12 = S.sum('ec', addDays(le, -364), le).sum;
  const avgPrice = e12 ? c12 / e12 : 0.16;
  const vals = S.values('b', addDays(le, -89), le);
  return `<a class="card" href="#/electricite">
    <div class="card-h"><span class="card-t elec">${ic('elec', 'plug')}Talon de consommation</span><span class="when">30 j</span></div>
    ${metric(num(w), 'W', { alt: prev != null ? chip(delta(w, prev), { label: `vs ${le.slice(0, 4) - 1}` }) : '' })}
    <div class="subline">Ce qui tourne en permanence (veilles, frigo, box) : ${kwh(yearKwh)} kWh/an, environ ${eur(yearKwh * avgPrice, 0)}.</div>
    ${chart({ type: 'bars', n: vals.length, values: vals, height: 70, bare: true, colors: () => 'var(--elec-2)' })}
  </a>`;
}

function powerCard() {
  const S = state.S, D = state.D;
  const le = S.last('pm');
  if (!le) return '';
  const mx = S.max('pm', addDays(le, -364), le);
  const kva = D.settings.kva * 1000;
  const share = mx ? mx.value / kva : null;
  const vals = S.values('pm', addDays(le, -89), le).map((v) => (v == null ? null : v / 1000));
  return `<div class="card">
    <div class="card-h"><span class="card-t">${ic('temp', 'gauge')}Puissance maximale</span><span class="when">12 mois</span></div>
    ${metric(num(mx?.value / 1000, 1), 'kVA', { alt: `sur ${D.settings.kva} kVA` })}
    <div class="subline">Pic le ${mx ? fmtDate(mx.date) : '—'} · ${share != null ? `${num(share * 100)} % de la puissance souscrite` : ''}</div>
    ${chart({ type: 'bars', n: vals.length, values: vals, height: 70, bare: true, colors: () => 'var(--temp)', yMax: D.settings.kva, refLine: { value: D.settings.kva } })}
    ${share != null && share < 0.55 && D.settings.kva > 6 ? `<div class="foot">Votre pic reste loin de ${D.settings.kva} kVA : une puissance inférieure réduirait l’abonnement.</div>` : ''}
  </div>`;
}

function winterCard() {
  const S = state.S, D = state.D;
  const lg = S.last('g');
  if (!lg) return '';
  const base = D.settings.djuBase;
  const rows = [];
  const s0 = heatingSeason(lg);
  for (let y = s0; y >= s0 - 3; y--) {
    const from = `${y}-09-01`;
    const sameTo = minD(addDays(from, diffDays(`${s0}-09-01`, lg)), `${y + 1}-08-31`);
    let g = 0, dj = 0, n = 0;
    for (let d = from; d <= sameTo; d = addDays(d, 1)) {
      const v = S.get('g', d), t = S.get('t', d);
      if (v == null) continue;
      g += v; n++; if (t != null) dj += dju(t, base);
    }
    if (n < 20) continue;
    rows.push({ y, g, dj, ratio: dj > 30 ? g / dj : null, n });
  }
  if (!rows.length) return '';
  const cur = rows[0];
  return `<a class="card" href="#/gaz">
    <div class="card-h"><span class="card-t gas">${ic('gas', 'flame')}Hivers comparés</span><span class="when">au ${fmtShort(lg)}</span></div>
    ${hbars(rows.map((r) => ({ label: `${r.y}-${String(r.y + 1).slice(2)}`, value: r.g, current: r.y === cur.y, color: r.y === cur.y ? 'var(--gas)' : null })), (v) => `${kwh(v)} kWh`)}
    <div class="subline" style="margin-top:10px">${rows.map((r) => `<span>${r.y}-${String(r.y + 1).slice(2)} : ${r.ratio ? `${num(r.ratio, 2)} kWh/DJU` : '—'}</span>`).join('')}</div>
    <div class="foot">Même période de chaque saison (depuis le 1er sept.). Le ratio kWh/DJU corrige l’effet du froid.</div>
  </a>`;
}

// ——— Électricité ———
function elecBounds(mode, a) {
  if (mode === 'day') return [a, a];
  if (mode === 'week') { const s = weekStart(a); return [s, addDays(s, 6)]; }
  if (mode === 'month') { const ym = monthKey(a); return [`${ym}-01`, monthEnd(ym)]; }
  return [`${a.slice(0, 4)}-01-01`, `${a.slice(0, 4)}-12-31`];
}
function shiftAnchor(mode, a, dir) {
  if (mode === 'day') return addDays(a, dir);
  if (mode === 'week') return addDays(a, 7 * dir);
  if (mode === 'month') return `${addMonths(monthKey(a), dir)}-01`;
  if (mode === 'season') return `${+a.slice(0, 4) + dir}${a.slice(4)}`;
  return `${+a.slice(0, 4) + dir}-01-01`;
}
function clampAnchor(S, a, key) {
  const first = S.first(key) || S.start, last = S.last(key) || S.end;
  return a < first ? first : a > last ? last : a;
}

function viewElec() {
  const S = state.S, D = state.D;
  const st = state.elec;
  if (!S.last('e')) return `${header('Électricité')}${demoBanner()}<div class="card empty">Pas encore de données Linky.</div>`;
  const first = S.first('e'), last = S.last('e');
  const [from, to] = elecBounds(st.mode, st.anchor);
  const nav = { prev: from > first, next: to < last };
  let title = '', sub = '', main = '', extra = [];

  if (st.mode === 'day') {
    const a = st.anchor;
    title = cap(fmtDate(a, { year: true }));
    const color = S.color(a);
    sub = color ? `${dot(color)} jour ${COLOR_LABEL[color].toLowerCase()}` : '';
    const cv = needCurves(addDays(a, -28), 29);
    const day = cv?.get(a);
    const e = S.get('e', a), c = S.get('ec', a), h = habit(S, 'e', a);
    if (!cv) main = '<div class="skeleton" style="height:220px"></div>';
    else if (!day?.curve) main = `<div class="empty">Pas de courbe de charge pour ce jour${e != null ? ` (total publié : ${kwh(e)} kWh)` : ''}.</div>`;
    else {
      const w = day.curve.map((x) => (x == null ? null : x * 2));
      const same = [7, 14, 21, 28].map((k) => cv.get(addDays(a, -k))?.curve).filter(Boolean);
      const avg = same.length ? Array.from({ length: 48 }, (_, i) => same.reduce((s, cc) => s + (cc[i] || 0), 0) / same.length * 2) : null;
      const slotColor = (i) => (i < 12 ? day.prevColor : day.color);
      main = chart({
        type: 'bars', n: 48, values: w, height: 230, ghostLine: avg, tickAt: 'edge',
        ticks: [[0, '0 h', 'start'], [12, '6 h'], [24, '12 h'], [36, '18 h'], [48, '24 h', 'end']],
        colors: (i) => (i < 12 || i >= 44 ? 'var(--elec-2)' : null), strip: (i) => slotColor(i),
        yFmt: (v) => (v >= 1000 ? `${num(v / 1000, 1)} kW` : `${num(v)} W`),
        tip: (i) => `<span class="c-sub">${slotLabel(i)}–${slotLabel(i + 1 > 47 ? 0 : i + 1)} · ${i < 12 || i >= 44 ? 'HC' : 'HP'} ${dot(slotColor(i))}</span><b>${watts(w[i])}</b><span class="c-sub">${num(day.curve[i] / 1000, 2)} kWh${avg ? ` · habitude ${watts(avg[i])}` : ''}</span>`,
      });
      main += legend([['var(--elec)', 'Heures pleines'], ['var(--elec-2)', 'Heures creuses'], ['var(--label-3)', 'Habitude (4 mêmes jours)', true]]);
    }
    const pm = S.get('pm', a), pmt = D.days.pmt[S.i(a)];
    main += `<div class="stats">
      ${stat('Total', kwh(e), 'kWh', chip(delta(e, h), { label: 'vs habitude' }))}
      ${stat('Coût', eur(c), '', S.est(a) ? 'estimé' : 'énergie seule')}
      ${stat('Heures pleines', kwh(S.get('hp', a)), 'kWh', e ? `${num((S.get('hp', a) / e) * 100)} %` : '')}
      ${stat('Heures creuses', kwh(S.get('hc', a)), 'kWh')}
      ${stat('Pic', pm != null ? num(pm / 1000, 2) : '—', 'kVA', pmt ? `à ${pmt}` : '')}
      ${stat('Talon', num(S.get('b', a)), 'W')}
    </div>`;
  } else {
    const days = diffDays(from, to) + 1;
    const end = minD(to, last);
    if (st.mode === 'week') {
      title = `Semaine du ${fmtShort(from)}`;
      sub = `au ${fmtDate(to, { weekday: false })}`;
    } else if (st.mode === 'month') { title = cap(fmtMonth(monthKey(from))); } else { title = from.slice(0, 4); }
    let values, ghost, stack, ticks, tip, n;
    if (st.mode === 'year') {
      const y = +from.slice(0, 4);
      n = 12;
      const ms = Array.from({ length: 12 }, (_, m) => `${y}-${String(m + 1).padStart(2, '0')}`);
      values = ms.map((ym) => S.sum('e', `${ym}-01`, monthEnd(ym)).sum);
      ghost = ms.map((ym) => S.sum('e', `${y - 1}${ym.slice(4)}-01`, monthEnd(`${y - 1}${ym.slice(4)}`)).sum);
      ticks = MONTH_LETTERS.map((l, i) => [i, l]);
      tip = (i) => (values[i] == null ? null : `<span class="c-sub">${cap(fmtMonth(ms[i]))}</span><b>${kwh(values[i])} kWh</b><span class="c-sub">${eur(costElec(S, `${ms[i]}-01`, monthEnd(ms[i])), 0)}${ghost[i] != null ? ` · ${y - 1} : ${kwh(ghost[i])} kWh` : ''}</span>`);
    } else {
      n = days;
      const dates = Array.from({ length: n }, (_, i) => addDays(from, i));
      values = dates.map((d) => S.get('e', d));
      stack = dates.map((d) => (S.get('hp', d) == null ? null : [S.get('hp', d), S.get('hc', d)]));
      const off = st.mode === 'week' ? -7 : null;
      ghost = dates.map((d) => S.get('e', off ? addDays(d, off) : lastYear(d)));
      ticks = st.mode === 'week' ? dates.map((d, i) => [i, dayShort(d)]) : [0, 7, 14, 21, 28].filter((i) => i < n).map((i) => [i, String(i + 1)]);
      tip = (i) => (values[i] == null ? null : tipDay(dates[i], `<b>${kwh(values[i])} kWh ${dot(S.color(dates[i]))}</b><span class="c-sub">${eur(S.get('ec', dates[i]))} · HP ${kwh(S.get('hp', dates[i]))} · HC ${kwh(S.get('hc', dates[i]))}</span>`));
      var strip = (i) => S.color(dates[i]);
    }
    main = chart({ type: 'bars', n, values: stack ? null : values, stack, stackColors: ['var(--elec)', 'var(--elec-2)'], ghost, ticks, tip, height: 230, strip: typeof strip === 'function' ? strip : null });
    main += legend(st.mode === 'year'
      ? [['var(--elec)', from.slice(0, 4)], ['var(--ghost)', String(+from.slice(0, 4) - 1)]]
      : [['var(--elec)', 'Heures pleines'], ['var(--elec-2)', 'Heures creuses'], ['var(--ghost)', st.mode === 'week' ? 'Semaine précédente' : String(+from.slice(0, 4) - 1)]]);
    // Statistiques, à période égale
    const cur = S.sum('e', from, end);
    const cmpFrom = st.mode === 'week' ? addDays(from, -7) : lastYear(from), cmpTo = st.mode === 'week' ? addDays(end, -7) : lastYear(end);
    const prev = S.sum('e', cmpFrom, cmpTo);
    const yoyW = st.mode === 'week' ? S.sum('e', addDays(from, -364), addDays(end, -364)) : null;
    const cost = costElec(S, from, end);
    const hp = S.sum('hp', from, end).sum, hc = S.sum('hc', from, end).sum;
    main += `<div class="stats">
      ${stat('Total', kwh(cur.sum), 'kWh', chip(delta(cur.sum, prev.n >= cur.n * 0.9 ? prev.sum : null), { label: st.mode === 'week' ? 'vs sem. préc.' : `vs ${+from.slice(0, 4) - 1}` }))}
      ${stat('Coût', eur(cost, cost > 100 ? 0 : 2), '', 'abonnement inclus')}
      ${stat('Par jour', kwh(cur.n ? cur.sum / cur.n : null), 'kWh', yoyW ? chip(delta(yoyW.sum ? cur.sum : null, yoyW.n >= cur.n * 0.9 ? yoyW.sum : null), { label: 'vs l’an dernier' }) : '')}
      ${stat('Heures creuses', hc != null && cur.sum ? num((hc / (hp + hc)) * 100) : '—', '%')}
      ${stat('Talon médian', num(S.median('b', from, end)), 'W')}
      ${(() => { const m = S.max('pm', from, end); return stat('Pic', m ? num(m.value / 1000, 2) : '—', 'kVA', m ? fmtShort(m.date) : ''); })()}
    </div>`;
    if (end < to && st.mode !== 'week') main += `<div class="foot">Période en cours : comparaison à période égale (jusqu’au ${fmtShort(end)}).</div>`;

    // Répartition Tempo
    const by = { BLUE: [0, 0, 0], WHITE: [0, 0, 0], RED: [0, 0, 0] };
    for (let d = from; d <= end; d = addDays(d, 1)) { const c = S.color(d), e = S.get('e', d); if (c && e != null) { by[c][0] += e; by[c][1] += S.get('ec', d) || 0; by[c][2]++; } }
    extra.push(`<div class="card"><div class="card-h"><span class="card-t">${ic('tempo', 'spark')}Par couleur Tempo</span><span class="when">kWh · €</span></div>
      ${hbars(['BLUE', 'WHITE', 'RED'].map((c) => ({ label: `${dot(c)} ${COLOR_LABEL[c]} <span class="c-sub">${by[c][2]} j</span>`, value: by[c][0], color: COLOR_VAR[c] })), (v) => `${kwh(v)} kWh`)}
      <div class="subline" style="margin-top:10px">${['BLUE', 'WHITE', 'RED'].map((c) => `<span>${dot(c)} ${eur(by[c][1], 0)}${by[c][0] ? ` · ${num((by[c][1] / by[c][0]) * 100, 1)} c/kWh` : ''}</span>`).join('')}</div></div>`);
    // Journée type
    const pf = needProfile(from, end), pp = needProfile(cmpFrom, cmpTo);
    if (pf && pf.days) {
      const series = [];
      if (pf.wk) series.push({ values: pf.wk, color: 'var(--elec)', width: 2.4 });
      if (pf.we) series.push({ values: pf.we, color: 'var(--accent)', width: 2 });
      if (pp?.all && pp.days) series.push({ values: pp.all, color: 'var(--label-3)', width: 1.6, dash: '4 4' });
      extra.push(`<div class="card span2"><div class="card-h"><span class="card-t elec">${ic('elec', 'bolt')}Journée type</span><span class="when">${pf.days} jours</span></div>
        ${chart({ type: 'line', n: 48, series, height: 190, tickAt: 'edge', ticks: [[0, '0 h', 'start'], [12, '6 h'], [24, '12 h'], [36, '18 h'], [48, '24 h', 'end']], bands: [[0, 12], [44, 48]], yFmt: (v) => (v >= 1000 ? `${num(v / 1000, 1)} kW` : `${num(v)} W`),
          tip: (i) => `<span class="c-sub">${slotLabel(i)}</span><b>${watts(pf.wk?.[i])}</b><span class="c-sub">week-end ${watts(pf.we?.[i])}${pp?.all ? ` · ${st.mode === 'week' ? 'sem. préc.' : +from.slice(0, 4) - 1} ${watts(pp.all[i])}` : ''}</span>` })}
        ${legend([['var(--elec)', 'Semaine', true], ['var(--accent)', 'Week-end et fériés', true], ...(pp?.all ? [['var(--label-3)', st.mode === 'week' ? 'Semaine précédente' : `Même période ${+from.slice(0, 4) - 1}`, true]] : []), ['var(--fill)', 'Heures creuses']])}</div>`);
    } else if (!pf) extra.push('<div class="card span2"><div class="skeleton" style="height:190px"></div></div>');
  }

  return `<section>${header('Électricité', '', `<button class="icon-btn" data-act="today" title="Dernier jour" aria-label="Dernier jour">${ICON.calendar}</button>`)}${demoBanner()}
    ${seg('emode', [['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année']], st.mode)}
    <div class="grid g3"><div class="card span3">${pnav(title, sub, nav)}${main}</div>${extra.join('')}</div></section>`;
}

// ——— Gaz ———
function gasBounds(mode, a) {
  if (mode === 'week') { const s = weekStart(a); return [s, addDays(s, 6)]; }
  if (mode === 'month') { const ym = monthKey(a); return [`${ym}-01`, monthEnd(ym)]; }
  const y = heatingSeason(a); return [`${y}-09-01`, `${y + 1}-08-31`];
}
function viewGas() {
  const S = state.S, D = state.D;
  const st = state.gas;
  if (!S.last('g')) return `${header('Gaz')}${demoBanner()}<div class="card empty">Pas encore de données Gazpar.</div>`;
  const base = D.settings.djuBase;
  const first = S.first('g'), last = S.last('g');
  const [from, to] = gasBounds(st.mode, st.anchor);
  const end = minD(to, last);
  const nav = { prev: from > first, next: to < last };
  let title, sub = '', chartHtml;
  const cmp = st.mode === 'week' ? (d) => addDays(d, -7) : lastYear;
  if (st.mode === 'season') {
    const y = +from.slice(0, 4);
    title = `Saison ${y}-${y + 1}`; sub = 'septembre → août';
    const ms = Array.from({ length: 12 }, (_, i) => addMonths(`${y}-09`, i));
    const values = ms.map((ym) => S.sum('g', `${ym}-01`, monthEnd(ym)).sum);
    const ghost = ms.map((ym) => { const p = addMonths(ym, -12); return S.sum('g', `${p}-01`, monthEnd(p)).sum; });
    const tm = ms.map((ym) => S.avg('t', `${ym}-01`, monthEnd(ym)));
    chartHtml = chart({ type: 'bars', n: 12, values, ghost, cls: 'gas', height: 230, ticks: ms.map((ym, i) => [i, MONTH_LETTERS[+ym.slice(5) - 1]]), y2: { values: tm, color: 'var(--temp)' },
      tip: (i) => (values[i] == null ? null : `<span class="c-sub">${cap(fmtMonth(ms[i]))}</span><b>${kwh(values[i])} kWh</b><span class="c-sub">${eur(costGas(S, `${ms[i]}-01`, monthEnd(ms[i])), 0)} · ${temp(tm[i])}${ghost[i] != null ? ` · an passé ${kwh(ghost[i])}` : ''}</span>`) });
    chartHtml += legend([['var(--gas)', `${y}-${y + 1}`], ['var(--ghost)', `${y - 1}-${y}`], ['var(--temp)', 'Température moyenne', true]]);
  } else {
    title = st.mode === 'week' ? `Semaine du ${fmtShort(from)}` : cap(fmtMonth(monthKey(from)));
    if (st.mode === 'week') sub = `au ${fmtDate(to, { weekday: false })}`;
    const n = diffDays(from, to) + 1;
    const dates = Array.from({ length: n }, (_, i) => addDays(from, i));
    const values = dates.map((d) => S.get('g', d)), ghost = dates.map((d) => S.get('g', cmp(d))), tv = dates.map((d) => S.get('t', d));
    const ticks = st.mode === 'week' ? dates.map((d, i) => [i, dayShort(d)]) : [0, 7, 14, 21, 28].filter((i) => i < n).map((i) => [i, String(i + 1)]);
    chartHtml = chart({ type: 'bars', n, values, ghost, cls: 'gas', height: 230, ticks, y2: { values: tv, color: 'var(--temp)' },
      tip: (i) => (values[i] == null ? null : tipDay(dates[i], `<b>${kwh(values[i])} kWh</b><span class="c-sub">${eur(S.get('gc', dates[i]))} · ${temp(tv[i])} · ${num(dju(tv[i], base), 1)} DJU</span>`)) });
    chartHtml += legend([['var(--gas)', 'Gaz'], ['var(--ghost)', st.mode === 'week' ? 'Semaine précédente' : String(+from.slice(0, 4) - 1)], ['var(--temp)', 'Température', true]]);
  }
  // Statistiques
  const cur = S.sum('g', from, end);
  const cf = st.mode === 'week' ? addDays(from, -7) : st.mode === 'season' ? lastYear(from) : lastYear(from);
  const ct = st.mode === 'week' ? addDays(end, -7) : lastYear(end);
  const prev = S.sum('g', cf, ct);
  const djuOf = (a, b) => { let s = 0, n = 0; for (let d = a; d <= b; d = addDays(d, 1)) { const t = S.get('t', d); if (t != null && S.get('g', d) != null) { s += dju(t, base); n++; } } return n ? s : null; };
  const dj = djuOf(from, end), djp = djuOf(cf, ct);
  const ratio = dj > 5 ? cur.sum / dj : null, ratioP = djp > 5 && prev.sum ? prev.sum / djp : null;
  const cost = costGas(S, from, end);
  const okPrev = prev.n >= cur.n * 0.9;
  const stats = `<div class="stats">
    ${stat('Total', kwh(cur.sum), 'kWh', chip(delta(cur.sum, okPrev ? prev.sum : null), { label: st.mode === 'week' ? 'vs sem. préc.' : 'vs an passé' }))}
    ${stat('Coût', eur(cost, cost > 100 ? 0 : 2), '', 'abonnement inclus')}
    ${stat('Par jour', kwh(cur.n ? cur.sum / cur.n : null), 'kWh')}
    ${stat('Température', temp(S.avg('t', from, end)), '', okPrev ? `${temp(S.avg('t', cf, ct))} l’an passé`.replace(' l’an passé', st.mode === 'week' ? ' sem. préc.' : ' l’an passé') : '')}
    ${stat('Degrés-jours', num(dj), 'DJU', djp ? `${num(djp)} avant` : '')}
    ${stat('Par degré-jour', ratio != null ? num(ratio, 2) : '—', 'kWh/DJU', chip(delta(ratio, okPrev ? ratioP : null), { label: 'corrigé du froid' }))}
  </div>`;

  // Signature énergétique : saison en cours vs précédente
  const s0 = heatingSeason(end);
  const sig = [s0, s0 - 1].map((y, k) => {
    const pts = [];
    for (let d = `${y}-09-01`; d <= minD(`${y + 1}-08-31`, last); d = addDays(d, 1)) { const g = S.get('g', d), t = S.get('t', d); if (g != null && t != null) pts.push([t, g]); }
    const fit = linreg(pts.filter(([t]) => t < base - 1));
    return { y, pts, fit, color: k === 0 ? 'var(--gas)' : 'var(--label-3)' };
  }).filter((s) => s.pts.length > 10);
  let sigCard = '';
  if (sig.length) {
    const f0 = sig[0].fit;
    sigCard = `<div class="card span2"><div class="card-h"><span class="card-t gas">${ic('gas', 'thermo')}Signature énergétique</span><span class="when">kWh/jour selon la température</span></div>
      ${chart({ type: 'scatter', series: sig.map((s) => ({ pts: s.pts, color: s.color, r: 2.4 })), lines: sig.filter((s) => s.fit).map((s) => ({ ...s.fit, color: s.color, x1: base })), height: 220, xFmt: (v) => `${v}°`, yFmt: (v) => num(v) })}
      ${legend(sig.map((s) => [s.color, `Saison ${s.y}-${String(s.y + 1).slice(2)}`]))}
      ${f0 ? `<div class="foot">Chaque degré en moins coûte environ <b>${num(-f0.b, 1)} kWh</b> par jour cette saison${sig[1]?.fit ? ` (contre ${num(-sig[1].fit.b, 1)} kWh la précédente)` : ''}. Hors chauffage (eau chaude, cuisson) : environ ${kwh(S.median('g', addDays(last, -300), addDays(last, -120)))} kWh/jour en été.</div>` : ''}
    </div>`;
  }
  return `<section>${header('Gaz', '', `<button class="icon-btn" data-act="today" title="Dernier jour" aria-label="Dernier jour">${ICON.calendar}</button>`)}${demoBanner()}
    ${seg('gmode', [['week', 'Semaine'], ['month', 'Mois'], ['season', 'Saison']], st.mode)}
    <div class="grid g3"><div class="card span3">${pnav(title, sub, nav)}${chartHtml}${stats}${end < to ? `<div class="foot">Période en cours : comparaison à période égale (jusqu’au ${fmtShort(end)}).</div>` : ''}</div>${sigCard}${winterCard()}</div></section>`;
}

// ——— Comparer ———
const YEAR_COLORS = ['var(--accent)', 'var(--label-2)', 'var(--label-3)', 'var(--label-4)'];
function viewCompare() {
  const S = state.S;
  const st = state.cmp;
  if (st.metric === 'elec' && !S.last('e') && S.last('g')) st.metric = 'gas';
  if (st.metric === 'gas' && !S.last('g') && S.last('e')) st.metric = 'elec';
  const metricKey = st.metric;
  const label = { elec: 'Électricité', gas: 'Gaz', cost: 'Coût total' }[metricKey];
  const color = { elec: 'var(--elec)', gas: 'var(--gas)', cost: 'var(--money)' }[metricKey];
  const seasonal = metricKey === 'gas';
  const end = metricKey === 'elec' ? S.last('e') : metricKey === 'gas' ? S.last('g') : maxD(S.last('e') || '', S.last('g') || '');
  if (!end) return `${header('Comparer')}${demoBanner()}<div class="card empty">Pas encore de données.</div>`;
  // Années (civiles, ou saisons sept.→août pour le gaz)
  const yEnd = seasonal ? heatingSeason(end) : +end.slice(0, 4);
  const yFirst = seasonal ? heatingSeason(S.start) : +S.start.slice(0, 4);
  const years = []; for (let y = yEnd; y >= Math.max(yFirst, yEnd - 3); y--) years.push(y);
  const months = (y) => Array.from({ length: 12 }, (_, i) => (seasonal ? addMonths(`${y}-09`, i) : `${y}-${String(i + 1).padStart(2, '0')}`));
  const val = (from, to) => {
    if (metricKey === 'elec') return S.sum('e', from, to);
    if (metricKey === 'gas') return S.sum('g', from, to);
    const e = costElec(S, from, to), g = costGas(S, from, to);
    return { sum: e == null && g == null ? null : (e || 0) + (g || 0), n: Math.max(S.sum('e', from, to).n, S.sum('g', from, to).n) };
  };
  const fmt = metricKey === 'cost' ? (v) => eur(v, 0) : (v) => `${kwh(v)} kWh`;
  const unit = metricKey === 'cost' ? '€' : 'kWh';
  const yLabel = (y) => (seasonal ? `${y}-${String(y + 1).slice(2)}` : String(y));
  const monthly = years.map((y) => months(y).map((ym) => { const f = `${ym}-01`; if (f > end) return null; const r = val(f, minD(monthEnd(ym), end)); return r.n ? r.sum : null; }));
  let chartHtml;
  if (st.mode === 'month') {
    const mlab = months(yEnd).map((ym) => MONTH_LETTERS[+ym.slice(5) - 1]);
    const allM = monthly.flat().filter((v) => v != null);
    chartHtml = chart({ type: 'line', n: 12, height: 250, yMin: allM.length && metricKey !== 'gas' ? Math.max(0, Math.min(...allM) * 0.7) : 0, series: years.map((y, k) => ({ values: monthly[k], color: k === 0 ? color : YEAR_COLORS[k], width: k === 0 ? 2.8 : 1.8, dots: k === 0 ? 3.2 : 0 })).reverse(),
      ticks: mlab.map((l, i) => [i, l]), yFmt: (v) => num(v),
      tip: (i) => `<span class="c-sub">${cap(monthName(+months(yEnd)[i].slice(5)))}</span>${years.map((y, k) => (monthly[k][i] != null ? `<div>${k === 0 ? '<b>' : ''}${yLabel(y)} : ${fmt(monthly[k][i])}${k === 0 ? '</b>' : ''}</div>` : '')).join('')}` });
  } else {
    // Cumul jour par jour
    const n = 366;
    const cum = years.map((y) => {
      const start = seasonal ? `${y}-09-01` : `${y}-01-01`;
      let acc = 0, any = false;
      return Array.from({ length: n }, (_, i) => {
        const d = addDays(start, i);
        if (d > end || (seasonal ? heatingSeason(d) !== y : +d.slice(0, 4) !== y)) return null;
        const r = metricKey === 'cost' ? (S.get('ec', d) ?? 0) + (S.get('gc', d) ?? 0) + (S.get('e', d) != null ? state.D.abo.elec / 365 : 0) : S.get(metricKey === 'elec' ? 'e' : 'g', d);
        if (r != null) { acc += r; any = true; }
        return any ? acc : null;
      });
    });
    const s0 = seasonal ? `${yEnd}-09-01` : `${yEnd}-01-01`;
    const tk = Array.from({ length: 12 }, (_, i) => [diffDays(s0, `${addMonths(s0.slice(0, 7), i)}-01`), MONTH_LETTERS[+addMonths(s0.slice(0, 7), i).slice(5) - 1]]);
    chartHtml = chart({ type: 'line', n, height: 250, series: years.map((y, k) => ({ values: cum[k], color: k === 0 ? color : YEAR_COLORS[k], width: k === 0 ? 2.8 : 1.8 })).reverse(), ticks: tk, yFmt: (v) => num(v),
      tip: (i) => { const d = addDays(s0, i); return `<span class="c-sub">au ${fmtShort(d)}</span>${years.map((y, k) => (cum[k][i] != null ? `<div>${k === 0 ? '<b>' : ''}${yLabel(y)} : ${fmt(cum[k][i])}${k === 0 ? '</b>' : ''}</div>` : '')).join('')}`; } });
  }
  // Tableau
  const totals = years.map((y, k) => monthly[k].reduce((a, b) => (b == null ? a : (a || 0) + b), null));
  const ytd = years.map((y) => {
    const start = seasonal ? `${y}-09-01` : `${y}-01-01`;
    const off = diffDays(seasonal ? `${yEnd}-09-01` : `${yEnd}-01-01`, end);
    const r = val(start, addDays(start, off));
    return r.n >= (off + 1) * 0.9 ? r.sum : null; // année incomplète : pas de comparaison
  });
  const table = `<div class="table-wrap"><table class="t"><thead><tr><th>${seasonal ? 'Mois' : 'Mois'}</th>${years.map((y) => `<th>${yLabel(y)}</th>`).join('')}${years.length > 1 ? '<th>Écart</th>' : ''}</tr></thead><tbody>
    ${months(yEnd).map((ym, i) => { const a = monthly[0][i], b = monthly[1]?.[i]; const d = delta(a, b); return `<tr><td>${cap(monthShort(+ym.slice(5)))}</td>${years.map((y, k) => `<td class="${k === 0 ? 'cur' : ''}">${monthly[k][i] == null ? '—' : num(monthly[k][i])}</td>`).join('')}${years.length > 1 ? `<td class="${d > 0.02 ? 'pos' : d < -0.02 ? 'neg' : ''}">${d == null ? '' : pct(d)}</td>` : ''}</tr>`; }).join('')}
    <tr><td><b>Total</b></td>${totals.map((t, k) => `<td class="cur">${t == null ? '—' : num(t)}</td>`).join('')}${years.length > 1 ? '<td></td>' : ''}</tr>
  </tbody></table></div><div class="foot">En ${unit}. Écart : ${yLabel(years[0])} face à ${years[1] ? yLabel(years[1]) : '—'}.</div>`;
  const ytdCard = `<div class="card"><div class="card-h"><span class="card-t">${ic('money', 'calendar')}${seasonal ? 'Depuis le 1er septembre' : 'Depuis le 1er janvier'}</span><span class="when">au ${fmtShort(end)}</span></div>
    ${hbars(years.map((y, k) => ({ label: yLabel(y), value: ytd[k], current: k === 0, color: k === 0 ? color : null })), fmt)}
    <div class="subline" style="margin-top:10px">${years.length > 1 ? `${chip(delta(ytd[0], ytd[1]))} <span>face à ${yLabel(years[1])}, à date égale</span>` : ''}</div></div>`;
  return `<section>${header('Comparer')}${demoBanner()}
    <div class="toolbar">${seg('cmetric', [['elec', 'Électricité'], ['gas', 'Gaz'], ['cost', 'Coût']], st.metric)}${seg('cmode', [['month', 'Par mois'], ['cum', 'Cumul']], st.mode)}</div>
    <div class="grid g3"><div class="card span2"><div class="card-h"><span class="card-t">${label}</span><span class="when">${seasonal ? 'saisons sept. → août' : 'années civiles'}</span></div>${chartHtml}${legend(years.map((y, k) => [k === 0 ? color : YEAR_COLORS[k], yLabel(y), true]))}</div>
    ${ytdCard}<div class="card span3">${table}</div></div></section>`;
}

// ——— Écran 16:9 ———
let screenTimer = null, wakeLock = null;
function viewScreen() {
  const S = state.S, D = state.D;
  const now = parisToday();
  const le = S.last('e'), lg = S.last('g');
  const T = D.tempo;
  const active = now.hour < 6 ? addDays(now.date, -1) : now.date;
  const period = now.hour >= 6 && now.hour < 22 ? 'HP' : 'HC';
  const ac = active === T?.today.date ? T.today.color : S.color(active);
  const price = ac && T?.prices?.[ac] ? T.prices[ac][period] : null;
  const tm = T?.tomorrow || {};
  const tmc = tm.color || tm.forecast?.color;
  const clock = `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}`;
  // Électricité hier
  const rc = D.recent.find((x) => x.date === le);
  const curve = rc ? rc.curve.map((x) => (x == null ? null : x * 2)) : null;
  const ev = le ? S.get('e', le) : null;
  // 30 jours
  const end = maxD(le || '', lg || '');
  const from = end ? addDays(end, -29) : null;
  const e30 = from ? S.values('e', from, end) : [], g30 = from ? S.values('g', from, end) : [], t30 = from ? S.values('t', from, end) : [];
  // Mois en cours
  const ym = end ? monthKey(end) : null;
  const mCur = ym && le ? S.sum('e', `${ym}-01`, le).sum : null, mPrev = ym && le ? S.sum('e', lastYear(`${ym}-01`), lastYear(le)).sum : null;
  const gCur = ym && lg ? S.sum('g', `${ym}-01`, lg).sum : null, gPrev = ym && lg ? S.sum('g', lastYear(`${ym}-01`), lastYear(lg)).sum : null;
  const cost12 = le ? (costElec(S, addDays(le, -364), le) || 0) + (lg ? costGas(S, addDays(lg, -364), lg) || 0 : 0) : null;
  const mdl = lg ? gasModel(S, D.settings.djuBase, addDays(lg, -1)) : null;
  const tg = lg ? S.get('t', lg) : null;
  const exp = mdl && tg != null ? mdl.a + mdl.b * dju(tg, D.settings.djuBase) : null;
  const s0 = lg ? heatingSeason(lg) : null;
  const seasonCur = lg ? S.sum('g', `${s0}-09-01`, lg).sum : null;
  const seasonPrev = lg ? S.sum('g', `${s0 - 1}-09-01`, lastYear(lg)).sum : null;
  const hb = le ? S.median('b', addDays(le, -29), le) : null;
  return `<div class="ecran">
    <div class="head">
      <div><div class="clock" data-clock>${clock}</div><div class="date">${cap(fmtDate(now.date, { year: false }))}</div></div>
      <div class="tempo-days">
        <div class="tday ${T?.today.color || ''}">${dot(T?.today.color)}<span><span class="lbl">Aujourd’hui</span> ${T?.today.color ? COLOR_LABEL[T.today.color] : '—'}</span></div>
        <div class="tday ${tmc || ''}">${dot(tmc)}<span><span class="lbl">Demain</span> ${tm.color ? COLOR_LABEL[tm.color] : tm.forecast ? `${COLOR_LABEL[tm.forecast.color]} ?` : '—'}</span></div>
        <div class="tday"><span><span class="lbl">${period}</span> <span class="price">${price != null ? num(price, 4) : '—'} €</span></span></div>
      </div>
    </div>
    <div class="tile r1a"><div class="tt"><span class="elec">Électricité · ${le ? relDay(le, now.date) : '—'}</span><span>${le ? dot(S.color(le)) : ''}</span></div>
      <div class="split"><div class="big">${kwh(ev)}<small>kWh</small></div><div class="mid">${eur(le ? S.get('ec', le) : null)}</div></div>
      <div class="note">${le ? chip(delta(ev, habit(S, 'e', le)), { label: 'vs habitude' }) : ''}${le && S.get('pm', le) ? `<span>pic ${watts(S.get('pm', le))}</span>` : ''}</div>
      ${curve ? chart({ type: 'bars', n: 48, values: curve, height: '100%', colors: (i) => (i < 12 || i >= 44 ? 'var(--elec-2)' : null), tickAt: 'edge', ticks: [[0, '0 h', 'start'], [12, '6 h'], [24, '12 h'], [36, '18 h'], [48, '24 h', 'end']], yFmt: (v) => (v >= 1000 ? `${num(v / 1000, 1)}k` : num(v)) }) : ''}
    </div>
    <div class="tile r1b"><div class="tt"><span class="gas">Gaz · ${lg ? relDay(lg, now.date) : '—'}</span><span>${tg != null ? temp(tg) : ''}</span></div>
      <div class="split"><div class="big">${kwh(lg ? S.get('g', lg) : null)}<small>kWh</small></div><div class="mid">${eur(lg ? S.get('gc', lg) : null)}</div></div>
      <div class="note">${chip(delta(lg ? S.get('g', lg) : null, exp), { label: 'vs attendu' })}${tg != null ? `<span>${num(dju(tg, D.settings.djuBase), 1)} DJU</span>` : ''}</div>
      ${lg ? chart({ type: 'bars', n: 14, values: S.values('g', addDays(lg, -13), lg), cls: 'gas', height: '100%', y2: { values: S.values('t', addDays(lg, -13), lg), color: 'var(--temp)' }, ticks: [[0, fmtShort(addDays(lg, -13))], [13, fmtShort(lg)]], yFmt: (v) => num(v) }) : ''}
    </div>
    <div class="tile r2a"><div class="tt"><span class="elec">30 jours · électricité</span><span>${kwh(S.sum('e', from || end, end).sum)} kWh</span></div>
      ${from ? chart({ type: 'bars', n: 30, values: e30, height: '100%', strip: (i) => S.color(addDays(from, i)), ticks: [[0, fmtShort(from)], [29, fmtShort(end)]], yFmt: (v) => num(v) }) : ''}
    </div>
    <div class="tile r2b"><div class="tt"><span class="gas">30 jours · gaz</span><span>${kwh(S.sum('g', from || end, end).sum)} kWh</span></div>
      ${from ? chart({ type: 'bars', n: 30, values: g30, cls: 'gas', height: '100%', y2: { values: t30, color: 'var(--temp)' }, ticks: [[0, fmtShort(from)], [29, fmtShort(end)]], yFmt: (v) => num(v) }) : ''}
    </div>
    <div class="tile r3"><div class="tt"><span>${ym ? cap(fmtMonth(ym, false)) : 'Mois'}</span><span>vs ${ym ? ym.slice(0, 4) - 1 : ''}</span></div>
      <div class="mid" style="color:var(--elec)">${kwh(mCur)}<small> kWh</small></div><div class="note">${chip(delta(mCur, mPrev))}</div>
      <div class="mid" style="color:var(--gas);margin-top:.3em">${kwh(gCur)}<small> kWh</small></div><div class="note">${chip(delta(gCur, gPrev))}</div>
    </div>
    <div class="tile r3"><div class="tt"><span class="money">12 mois</span><span>tout compris</span></div>
      <div class="big" style="font-size:2.4em">${eur(cost12, 0)}</div>
      <div class="note"><span>${eur(cost12 / 12, 0)} par mois</span></div>
    </div>
    <div class="tile r3"><div class="tt"><span class="gas">Saison de chauffe</span><span>${s0 ? `${s0}-${String(s0 + 1).slice(2)}` : ''}</span></div>
      <div class="mid">${kwh(seasonCur)}<small> kWh</small></div><div class="note">${chip(delta(seasonCur, seasonPrev), { label: 'à date égale' })}</div>
    </div>
    <div class="tile r3"><div class="tt"><span class="elec">Talon</span><span>30 j</span></div>
      <div class="mid">${num(hb)}<small> W</small></div><div class="note"><span>${kwh(hb != null ? (hb * 8760) / 1000 : null)} kWh/an en veille</span></div>
      <div class="stamp" style="margin-top:auto">${D.demo ? 'Données fictives · ' : ''}MAJ ${hhmm(Date.parse(D.generated_at))}</div>
    </div>
    <button class="exit" data-act="exit-screen" hidden>Quitter</button>
  </div>`;
}
function screenTick() {
  clearInterval(screenTimer);
  let lastReload = Date.now();
  screenTimer = setInterval(() => {
    if (route() !== 'ecran') { clearInterval(screenTimer); return; }
    const n = parisToday();
    const el = document.querySelector('[data-clock]');
    if (el) el.textContent = `${String(n.hour).padStart(2, '0')}:${String(n.minute).padStart(2, '0')}`;
    if (Date.now() - lastReload > 10 * 60e3) { lastReload = Date.now(); loadDashboard(); }
  }, 15e3);
  if ('wakeLock' in navigator && !wakeLock) navigator.wakeLock.request('screen').then((w) => { wakeLock = w; w.addEventListener('release', () => { wakeLock = null; }); }).catch(() => {});
}

// ——— Réglages ———
function viewSettings() {
  const D = state.D;
  const owner = D?.access?.owner;
  if (owner && !state.settings && !state.pending.has('settings')) {
    state.pending.add('settings');
    api('/api/energie/settings').then((r) => { state.settings = r; }).catch(() => {}).finally(() => { state.pending.delete('settings'); render(); });
  }
  const s = state.settings;
  const theme = LS.get('en_theme', 'auto');
  const parts = [header('Réglages')];
  parts.push('<div class="settings">');
  parts.push(`<div class="section-h"><h2>Compte</h2></div>${accountSection()}`);
  if (!owner) {
    if (state.user && D?.access?.reason === 'not_owner') parts.push(`<p class="caption">Le secret <code>DASHBOARD_EMAILS</code> existe mais ne contient pas <b>${esc(state.user.email)}</b>. Sur Cloudflare (tempo → Settings → Variables and secrets), modifiez-le avec le crayon et collez exactement cette adresse.</p>`);
    parts.push(`<p class="caption">${state.user ? 'Ce compte n’a pas accès aux données réelles. ' : ''}Le tableau de bord affiche les vraies données uniquement à l’adresse configurée dans le secret <code>DASHBOARD_EMAILS</code> du Worker. Les autres voient un aperçu fictif.${state.screenKey ? ' Cet appareil utilise une clé d’écran.' : ''}</p>`);
  }
  if (owner && s) {
    const L = s.status.linky || {}, G = s.status.gas || {}, W = s.status.weather || {};
    const stl = (x, okText) => (x?.ok ? `<span class="val ok">● ${okText}</span>` : x?.error ? '<span class="val ko">⚠︎ erreur</span>' : '<span class="val">—</span>');
    // État du branchement : ce qui reste à faire pour avoir de vraies données
    const steps = [
      ['Accès à vos données', true, 'Secret DASHBOARD_EMAILS'],
      ['Jeton Linky', s.linky.configured, 'Collez-le dans la section Linky ci-dessous'],
      ['Courbe de charge Enedis', !!L.lastCurve, L.lastDaily ? 'À activer dans l’espace Enedis (consommation horaire)' : 'Arrive avec les premières données Linky'],
      ['Jeton d’import gaz', s.ingest.configured, 'Secret INGEST_TOKEN sur le Worker et dans GitHub'],
      ['Données gaz reçues', !!G.last, 'Identifiants GRDF dans GitHub, puis lancer l’action Gazpar'],
      ['Prix du gaz de votre contrat', !(s.settings.gas.length === 1 && /repère CRE/.test(s.settings.gas[0].label || '')), 'Section Prix du gaz ci-dessous'],
    ];
    const todo = steps.filter((x) => !x[1]).length;
    parts.push(`<div class="section-h"><h2>Branchement ${todo ? `· ${todo} étape${todo > 1 ? 's' : ''} restante${todo > 1 ? 's' : ''}` : '· terminé'}</h2></div>
      <div class="group">${steps.map(([t, ok, hint]) => `<div class="cell"><span class="grow">${t}${ok ? '' : `<div class="sub">${hint}</div>`}</span><span class="val ${ok ? 'ok' : 'ko'}">${ok ? '●' : '○'}</span></div>`).join('')}</div>`);
    parts.push(`<div class="section-h"><h2>Linky — électricité</h2></div>
      <div class="group">
        <div class="cell"><span class="grow">Conso API<div class="sub">${s.linky.configured ? `PRM ${esc(s.linky.prm || '')} · jeton ${s.linky.source === 'secret' ? 'en secret Worker' : 'enregistré ici'}${s.linky.expires ? ` · expire le ${fmtDate(s.linky.expires, { weekday: false, year: true })}` : ''}` : 'Pas encore de jeton'}</div></span>${stl(L, L.lastDaily ? fmtShort(L.lastDaily) : 'ok')}</div>
        ${L.error ? `<div class="cell"><span class="grow"><div class="sub" style="color:var(--up)">${esc(L.error)}</div></span></div>` : ''}
        ${s.linky.configured ? `<div class="cell"><span class="grow">Historique<div class="sub">Journalier depuis ${L.dailyFrom ? fmtDate(L.dailyFrom, { weekday: false, year: true }) : '—'}${L.dailyDone ? ' (complet)' : ' (rattrapage en cours)'} · courbe depuis ${L.curveFrom ? fmtDate(L.curveFrom, { weekday: false, year: true }) : '—'}${L.curveDone ? ' (complète)' : ''}</div></span></div>` : ''}
        ${s.linky.source !== 'secret' ? `<form class="cell" data-form="linky"><span class="grow"><textarea name="token" placeholder="Coller le jeton Conso API (eyJ…)" aria-label="Jeton Conso API" spellcheck="false" autocomplete="off"></textarea></span></form>` : ''}
      </div>
      <div class="spacer"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 16px">${s.linky.source !== 'secret' ? '<button class="btn-s" data-act="save-linky">Enregistrer le jeton</button>' : ''}<button class="btn-s ghost" data-act="sync" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Synchronisation…' : 'Synchroniser maintenant'}</button>${s.linky.source === 'app' ? '<button class="btn-s ghost" data-act="del-linky" style="color:var(--red)">Retirer</button>' : ''}</div>
      <p class="caption">Le jeton s’obtient en donnant votre accord sur <a href="https://conso.boris.sh" target="_blank" rel="noopener">conso.boris.sh</a> (compte Enedis). Pour la courbe de charge, activez aussi « l’enregistrement de la consommation horaire » dans votre <a href="https://mon-compte-particulier.enedis.fr" target="_blank" rel="noopener">espace Enedis</a>. Le Worker récupère la veille chaque matin et rattrape l’historique (jusqu’à 3 ans de journalier, 2 ans de courbe) en quelques heures.</p>`);
    parts.push(`<div class="section-h"><h2>Gazpar — gaz</h2></div>
      <div class="group">
        <div class="cell"><span class="grow">Script GRDF (pygazpar)<div class="sub">${G.last ? `Dernier jour reçu : ${fmtDate(G.last, { weekday: false, year: true })}` : 'Aucune donnée reçue'}${G.source ? ` · ${esc(G.source)}` : ''}</div></span>${stl(G, G.last ? fmtShort(G.last) : 'ok')}</div>
        ${G.error ? `<div class="cell"><span class="grow"><div class="sub" style="color:var(--up)">${esc(G.error)}</div></span></div>` : ''}
        <div class="cell"><span class="grow">Jeton d’import<div class="sub">${s.ingest.configured ? 'Secret INGEST_TOKEN configuré' : 'Secret INGEST_TOKEN manquant'}</div></span><span class="val ${s.ingest.configured ? 'ok' : 'ko'}">${s.ingest.configured ? '●' : '⚠︎'}</span></div>
      </div>
      <p class="caption">GRDF n’offre pas d’API aux particuliers : un script (GitHub Actions ou Raspberry Pi) se connecte à votre espace GRDF avec <a href="https://github.com/ssenart/pygazpar" target="_blank" rel="noopener">pygazpar</a> et pousse les relevés ici. Voir <code>docs/ENERGIE.md</code>.</p>`);
    parts.push(`<div class="section-h"><h2>Météo</h2></div>
      <div class="group"><div class="cell"><span class="grow">Open-Meteo · ${esc(s.settings.location.name)}<div class="sub">${num(s.settings.location.lat, 2)}, ${num(s.settings.location.lon, 2)}${W.from ? ` · depuis ${fmtDate(W.from, { weekday: false, year: true })}` : ''}</div></span>${stl(W, 'ok')}</div></div>`);
    const gp = s.settings.gas;
    parts.push(`<div class="section-h"><h2>Contrat</h2></div>
      <form class="group" data-form="settings">
        <label class="cell"><span class="grow">Puissance souscrite</span><select name="kva">${[3, 6, 9, 12, 15, 18, 24, 30, 36].map((k) => `<option value="${k}" ${k === s.settings.kva ? 'selected' : ''}>${k} kVA</option>`).join('')}</select></label>
        <label class="cell"><span class="grow">Seuil des degrés-jours<div class="sub">Température sous laquelle on chauffe</div></span><input class="num" type="number" name="djuBase" min="10" max="22" step="0.5" value="${s.settings.djuBase}"> °C</label>
      </form>
      <div class="section-h"><h2>Prix du gaz (TTC)</h2></div>
      <div class="group" data-gas>
        ${gp.map((p, i) => `<div class="cell gas-period" data-i="${i}"><label class="gp-from"><span>Depuis le</span><input type="date" name="from" value="${p.from}"></label><label><span>€ / kWh</span><input type="number" name="kwh" step="0.0001" value="${p.kwh}" inputmode="decimal"></label><label><span>Abonnement € / an</span><input type="number" name="abo" step="0.01" value="${p.abo}" inputmode="decimal"></label><button class="x" data-act="del-gas" data-i="${i}" aria-label="Supprimer cette période">⊖</button></div>`).join('')}
        <button class="cell" data-act="add-gas" style="color:var(--accent)">＋ Ajouter une période de prix</button>
      </div>
      <p class="caption">Par défaut, prix repère CRE (chauffage, novembre 2026) : remplacez-le par celui de votre contrat EDF (facture ou espace client).</p>
      <div class="spacer"></div><div style="margin:0 16px"><button class="btn" data-act="save-settings">Enregistrer</button></div>`);
    parts.push(`<div class="section-h"><h2>Écrans</h2></div>
      <div class="group">
        <a class="cell" href="#/ecran"><span class="grow">Ouvrir le mode écran<div class="sub">16:9, iPad, écran mural · tout tient sur une page</div></span><span class="chev">›</span></a>
        <button class="cell" data-act="screen-key"><span class="grow">Créer un lien pour un écran<div class="sub">Accès en lecture seule, sans connexion${s.screenKey ? ' · une clé existe déjà (la recréer invalide l’ancienne)' : ''}</div></span><span class="val">Créer</span></button>
        ${s.screenKey ? '<button class="cell" data-act="revoke-key" style="color:var(--red)">Révoquer la clé d’écran</button>' : ''}
      </div>`);
  } else if (owner) parts.push('<div class="spacer"></div><div class="skeleton"></div>');
  parts.push(`<div class="section-h"><h2>Affichage</h2></div>
    <div class="group">
      <div class="cell"><span class="grow">Apparence</span>${seg('theme', [['auto', 'Auto'], ['light', 'Clair'], ['dark', 'Sombre']], theme).replace('class="seg"', 'class="seg inline"')}</div>
      ${owner ? `<label class="cell"><span class="grow">Afficher l’aperçu fictif<div class="sub">Pour montrer l’app sans vos données</div></span><input type="checkbox" data-act="toggle-demo" ${state.forceDemo ? 'checked' : ''}></label>` : ''}
      ${state.screenKey ? '<button class="cell" data-act="forget-key" style="color:var(--red)">Oublier la clé d’écran de cet appareil</button>' : ''}
    </div>
    <div class="section-h"><h2>Liens</h2></div>
    <div class="group">
      <a class="cell" href="/tempo/"><span class="grow">Tempo<div class="sub">Couleur du jour, prévisions, calendrier</div></span><span class="chev">›</span></a>
      <a class="cell" href="https://github.com/vincent-bidaux/energie/blob/main/docs/ENERGIE.md" target="_blank" rel="noopener"><span class="grow">Documentation<div class="sub">Sources, calculs, branchement des compteurs</div></span><span class="chev">›</span></a>
    </div>
    <p class="caption">Données : Enedis via Conso API, GRDF via pygazpar, météo <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0), couleurs Tempo RTE. Prix Tempo historiques et grilles EDF au ${'1er août 2026'}.</p>
  </div>`);
  return `<section>${parts.join('')}</section>`;
}
function accountSection() {
  if (state.user) {
    return `<div class="group"><div class="cell"><span class="grow">${esc(state.user.email)}<div class="sub">${state.D?.access?.owner ? 'Propriétaire · données réelles' : 'Connecté · aperçu uniquement'}</div></span></div><button class="cell" data-act="logout" style="color:var(--red)">Se déconnecter</button></div>`;
  }
  if (state.auth.step === 'code') {
    return `<form class="group" data-form="code"><div class="cell"><input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Code à 6 chiffres" aria-label="Code reçu par email"></div></form>
      <p class="caption">Code envoyé à ${esc(state.auth.email)}.</p><div class="spacer"></div><div style="margin:0 16px"><button class="btn" data-act="verify">Valider</button><div class="spacer"></div><button class="btn secondary" data-act="restart">Changer d’adresse</button></div>`;
  }
  return `<form class="group" data-form="email"><div class="cell"><input type="email" name="email" autocomplete="email" placeholder="vous@exemple.fr" aria-label="Adresse email" value="${esc(state.auth.email)}"></div></form>
    <div class="spacer"></div><div style="margin:0 16px"><button class="btn" data-act="request">Recevoir un code</button></div>
    <p class="caption">Même compte que l’app Tempo : un code par email, sans mot de passe.</p>`;
}

// ——— Événements ———
const toastEl = document.getElementById('toast');
let toastT;
function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { toastEl.hidden = true; }, 2600); }

function readGasPeriods() {
  return [...view.querySelectorAll('[data-gas] .gas-period')].map((row) => ({
    from: row.querySelector('[name=from]').value, kwh: +row.querySelector('[name=kwh]').value, abo: +row.querySelector('[name=abo]').value,
  })).filter((p) => p.from);
}

view.addEventListener('click', async (e) => {
  const segBtn = e.target.closest('[data-seg]');
  if (segBtn) {
    const { seg: name, val } = segBtn.dataset;
    if (name === 'emode') { state.elec.mode = val; }
    if (name === 'gmode') state.gas.mode = val;
    if (name === 'cmetric') state.cmp.metric = val;
    if (name === 'cmode') state.cmp.mode = val;
    if (name === 'theme') { LS.set('en_theme', val); if (val === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = val; }
    render();
    return;
  }
  const dayLink = e.target.closest('[data-elec-day]');
  if (dayLink) { state.elec.mode = 'day'; state.elec.anchor = dayLink.dataset.elecDay; }
  const el = e.target.closest('[data-act]');
  if (!el) {
    if (route() === 'ecran') { const x = view.querySelector('[data-act="exit-screen"]'); if (x) { x.hidden = false; clearTimeout(x._t); x._t = setTimeout(() => { x.hidden = true; }, 4000); } }
    return;
  }
  const act = el.dataset.act;
  const r = route();
  if (act === 'prev' || act === 'next') {
    const dir = act === 'prev' ? -1 : 1;
    if (r === 'electricite') state.elec.anchor = clampAnchor(state.S, shiftAnchor(state.elec.mode, state.elec.anchor, dir), 'e');
    if (r === 'gaz') state.gas.anchor = clampAnchor(state.S, shiftAnchor(state.gas.mode === 'season' ? 'season' : state.gas.mode, state.gas.anchor, dir), 'g');
    render();
  }
  if (act === 'today') {
    if (r === 'electricite') state.elec.anchor = state.S.last('e');
    if (r === 'gaz') state.gas.anchor = state.S.last('g');
    render();
  }
  if (act === 'reload') loadDashboard();
  if (act === 'exit-screen') { location.hash = '#/'; }
  if (act === 'request') {
    const email = view.querySelector('input[name=email]')?.value.trim();
    if (!email) return;
    try { await api('/api/auth/request', { method: 'POST', body: { email } }); state.auth = { step: 'code', email }; render(); view.querySelector('input[name=code]')?.focus(); } catch (err) { toast(err.message === 'rate_limited' ? 'Patientez un peu avant de redemander' : 'Envoi impossible'); }
  }
  if (act === 'verify') await verify();
  if (act === 'restart') { state.auth.step = 'email'; render(); }
  if (act === 'logout') { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); state.user = null; state.settings = null; await loadDashboard(); toast('Déconnecté'); }
  if (act === 'save-linky') {
    const token = view.querySelector('textarea[name=token]')?.value.trim();
    if (!token) return toast('Collez le jeton d’abord');
    try { await api('/api/energie/linky', { method: 'PUT', body: { token } }); toast('Jeton enregistré, récupération lancée'); state.settings = null; await loadDashboard(); } catch (err) { toast(err.message === 'invalid_token' ? 'Jeton invalide' : err.message === 'invalid_prm' ? 'PRM introuvable dans le jeton' : 'Enregistrement impossible'); }
  }
  if (act === 'del-linky') { if (!confirm('Retirer le jeton Linky ? Les données déjà importées sont conservées.')) return; await api('/api/energie/linky', { method: 'DELETE' }).catch(() => {}); state.settings = null; render(); }
  if (act === 'sync') {
    state.busy = true; render();
    try { const res = await api('/api/energie/sync', { method: 'POST' }); toast(res.linky?.error ? `Linky : ${res.linky.error}` : 'Données à jour'); } catch { toast('Synchronisation impossible'); }
    state.busy = false; state.settings = null; await loadDashboard();
  }
  if (act === 'add-gas') { state.settings.settings.gas = [...readGasPeriods(), { from: parisToday().date, kwh: 0.15, abo: 300 }]; render(); }
  if (act === 'del-gas') { const g = readGasPeriods(); g.splice(+el.dataset.i, 1); state.settings.settings.gas = g.length ? g : state.settings.settings.gas; render(); }
  if (act === 'save-settings') {
    const f = view.querySelector('[data-form=settings]');
    const settings = { ...state.settings.settings, kva: +f.kva.value, djuBase: +f.djuBase.value, gas: readGasPeriods() };
    try { const res = await api('/api/energie/settings', { method: 'PUT', body: { settings } }); state.settings.settings = res.settings; toast('Enregistré'); await loadDashboard(); } catch { toast('Enregistrement impossible'); }
  }
  if (act === 'screen-key') {
    try {
      const { key } = await api('/api/energie/screen-key', { method: 'POST' });
      const link = `${location.origin}/dashboard/#/ecran?k=${encodeURIComponent(key)}`;
      try { await navigator.clipboard.writeText(link); toast('Lien copié : ouvrez-le sur l’écran'); } catch { prompt('Lien de l’écran (à ouvrir sur l’appareil) :', link); }
      state.settings = null; render();
    } catch { toast('Création impossible'); }
  }
  if (act === 'revoke-key') { await api('/api/energie/screen-key', { method: 'DELETE' }).catch(() => {}); state.settings = null; render(); toast('Clé révoquée'); }
  if (act === 'forget-key') { state.screenKey = null; LS.set('en_screen_key', null); loadDashboard(); }
});
view.addEventListener('change', (e) => {
  if (e.target.matches('[data-act="toggle-demo"]')) { state.forceDemo = e.target.checked; LS.set('en_demo', state.forceDemo); loadDashboard(); }
});
view.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target.dataset.form;
  if (f === 'email') view.querySelector('[data-act="request"]').click();
  if (f === 'code') verify();
});
async function verify() {
  const code = view.querySelector('input[name=code]')?.value.replace(/\D/g, '');
  if (code?.length !== 6) return toast('Code à 6 chiffres');
  try {
    const res = await api('/api/auth/verify', { method: 'POST', body: { email: state.auth.email, code } });
    state.user = res.user; state.auth = { step: 'email', email: '' }; state.settings = null;
    toast('Connecté'); await loadDashboard();
  } catch (err) { toast(err.message === 'invalid_code' ? 'Code incorrect' : err.message === 'expired' ? 'Code expiré' : 'Connexion impossible'); }
}

// Clé d'écran passée dans l'URL (#/ecran?k=…)
(() => {
  const m = location.hash.match(/[?&]k=([^&]+)/);
  if (m) { state.screenKey = decodeURIComponent(m[1]); LS.set('en_screen_key', state.screenKey); history.replaceState(null, '', `${location.pathname}#/ecran`); }
})();

let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => drawCharts(view), 120); });
window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.D && Date.now() - state.loadedAt > 30 * 60e3) loadDashboard(); });

render();
api('/api/me').then((r) => { state.user = r.user; }).catch(() => {}).finally(loadDashboard);
