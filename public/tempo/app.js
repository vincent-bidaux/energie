// Tempo — application mobile (vanilla JS, sans build).
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const LABEL = { BLUE: 'Bleu', WHITE: 'Blanc', RED: 'Rouge' };
const CH = { B: 'BLUE', W: 'WHITE', R: 'RED' };
const COLORS = ['BLUE', 'WHITE', 'RED'];
const CACHE_KEY = 'tempo:data:v1';
const PREFS_KEY = 'tempo:prefs:v1';

// ——— utilitaires ———
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toUTC = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => fromUTC(toUTC(iso) + n * 864e5);
const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
const weekday = (iso) => new Date(toUTC(iso)).getUTCDay();
const seasonStart = (s) => `${s.slice(0, 4)}-09-01`;
const seasonEnd = (s) => `${s.slice(5, 9)}-08-31`;
const seasonOf = (iso) => { const y = +iso.slice(0, 4); const st = +iso.slice(5, 7) >= 9 ? y : y - 1; return `${st}-${st + 1}`; };
const seasonLabel = (s) => s.replace('-', '–');
const fmt = (iso, opts) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...opts }).format(new Date(`${iso}T12:00:00Z`));
const fmtLong = (iso) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = (iso) => fmt(iso, { day: 'numeric', month: 'short' }).replace(/^1 /, '1er ');
const fmtDay = (iso) => fmt(iso, { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ');
const euro = (v, d = 4) => `${v.toFixed(d).replace('.', ',')} €`;
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const pct = (p) => `${Math.round(p * 100)} %`;
const parisParts = (ts = Date.now()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, h: +p.hour, m: +p.minute, s: +p.second };
};
const hhmm = (ts) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
const dur = (min) => { const h = Math.floor(min / 60), m = min % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`; };

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return `${y}-${String(Math.floor((h + l - 7 * m + 114) / 31)).padStart(2, '0')}-${String(((h + l - 7 * m + 114) % 31) + 1).padStart(2, '0')}`;
}
const holCache = {};
const isHoliday = (iso) => {
  const y = +iso.slice(0, 4);
  holCache[y] ||= new Set([`${y}-01-01`, addDays(easter(y), 1), `${y}-05-01`, `${y}-05-08`, addDays(easter(y), 39), addDays(easter(y), 50), `${y}-07-14`, `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-25`]);
  return holCache[y].has(iso);
};

// ——— état ———
const state = { data: null, user: null, error: null, calSeason: null, histMode: 'RED', loading: true };
const defaults = { palette: 'classique', alerts: { red: false, white: false }, updatedAt: 0 };
let prefs = (() => { try { return { ...defaults, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { ...defaults }; } })();

function savePrefs(patch, { sync = true } = {}) {
  prefs = { ...prefs, ...patch, updatedAt: Date.now() };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  applyPrefs();
  if (sync && state.user) pushPrefs();
}
function applyPrefs() { document.documentElement.dataset.palette = prefs.palette === 'classique' ? '' : prefs.palette; }
let pushTimer;
function pushPrefs() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => api('/api/prefs', { method: 'PUT', body: { prefs } }).catch(() => toast('Synchronisation impossible')), 500);
}

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.data = j; e.status = r.status; throw e; }
  return j;
}

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2200);
}

// ——— données ———
async function load({ silent = false } = {}) {
  try {
    const d = await api('/api/v1/app');
    state.data = d; state.error = null;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch {}
  } catch (e) {
    state.error = e.message;
    if (!silent && !state.data) toast('Hors ligne : dernières données affichées');
  }
  state.loading = false;
  // ne pas effacer une saisie en cours dans les réglages
  if (silent && lastRoute === 'reglages' && document.activeElement?.matches('input')) return;
  render();
}
try { const c = localStorage.getItem(CACHE_KEY); if (c) { state.data = JSON.parse(c); state.loading = false; } } catch {}

function seasonById(id) { return state.data?.seasons.find((s) => s.id === id); }
function officialColor(date) {
  const d = state.data; if (!d) return null;
  if (d.official?.[date]) return d.official[date];
  const s = seasonById(seasonOf(date));
  return s ? CH[s.str[diffDays(seasonStart(s.id), date)]] || null : null;
}
function forecastFor(date) { return state.data?.forecast.find((f) => f.date === date) || null; }
function trendFor(date) {
  const t = state.data?.trend; if (!t) return null;
  const i = diffDays(t.start, date);
  const v = t.values[i]; return v ? { WHITE: v[0], RED: v[1] } : null;
}
function tariffAt(date) { const ts = state.data?.meta?.tariffs || []; return ts.find((t) => date >= t.from) || ts.at(-1); }

// ——— composants ———
const bars3 = (p) => `<div class="bars3" aria-hidden="true"><i class="b" style="width:${p.BLUE * 100}%"></i><i class="w" style="width:${p.WHITE * 100}%"></i><i class="r" style="width:${p.RED * 100}%"></i></div>`;

function hero(now) {
  const cur = now.current, color = cur.color;
  const p = parisParts();
  if (!color) {
    return `<section class="hero pending"><div class="eyebrow">Aujourd’hui</div><div class="big">—</div><div class="sub">Couleur pas encore disponible</div></section>`;
  }
  const minutesNow = p.h * 60 + p.m;
  const sinceSix = ((minutesNow - 360) + 1440) % 1440; // minutes écoulées depuis 6 h
  const nextMin = cur.period === 'HP' ? 22 * 60 - minutesNow : (minutesNow >= 22 * 60 ? 24 * 60 - minutesNow + 360 : 360 - minutesNow);
  const nextLabel = cur.period === 'HP' ? `Heures creuses dans ${dur(nextMin)}` : `Heures pleines dans ${dur(nextMin)}`;
  const yesterdayNote = cur.tempoDate !== now.date ? `<div class="sub" style="font-size:14px;margin-top:2px">Journée Tempo d’hier, jusqu’à 6 h</div>` : '';
  const ppNote = now.today.pp ? `<span class="chip">Jour PP</span>` : '';
  return `<section class="hero c-${color}" aria-label="Couleur en cours : ${LABEL[color]}">
    <div class="orb"></div>
    <div style="display:flex;justify-content:space-between;align-items:center"><div class="eyebrow">Maintenant · ${esc(now.time)}</div>${ppNote}</div>
    <div class="big">${LABEL[color]}</div>
    <div class="sub">${cur.period === 'HP' ? 'Heures pleines · 6 h → 22 h' : 'Heures creuses · 22 h → 6 h'}</div>${yesterdayNote}
    <div class="price">
      <div><span class="v tnum">${cur.price != null ? euro(cur.price) : '—'}</span><span class="u">/kWh</span></div>
      <span class="chip">${nextLabel}</span>
    </div>
    <div class="dayline" aria-hidden="true">
      <div class="track"><div class="hc" style="left:${(16 / 24) * 100}%;right:0"></div><div class="fill" style="width:${(sinceSix / 1440) * 100}%"></div></div>
      <div class="ticks"><span>6 h</span><span>12 h</span><span>18 h</span><span>22 h</span><span>6 h</span></div>
    </div>
  </section>`;
}

function tomorrowTile(now) {
  const t = now.tomorrow;
  const pp = t.pp ? `<span class="badge red" style="align-self:flex-start;margin-bottom:6px">Jour PP annoncé</span>` : '';
  if (t.color) {
    const at = t.publishedAt ? ` · relevée à ${hhmm(t.publishedAt)}` : '';
    return `<button class="tile colored c-${t.color}" data-day="${t.date}"><div class="pill-orb"></div><div class="eyebrow">Demain</div>${pp}<div class="label">${LABEL[t.color]}</div><div class="meta">${esc(fmt(t.date, { weekday: 'long', day: 'numeric' }))}${at}</div></button>`;
  }
  const f = t.forecast;
  const p = parisParts();
  const wait = p.h < 11 ? 'Annonce RTE vers 10 h 30' : 'En attente de RTE';
  if (!f) return `<div class="tile shimmer"><div class="eyebrow">Demain</div><div class="label">…</div><div class="meta">${wait}</div></div>`;
  return `<button class="tile forecast c-${f.color}" data-day="${t.date}" style="--p:${Math.round(f.p[f.color] * 100)}"><div class="pill-orb"></div><div class="eyebrow">Demain · prévision</div>${pp}<div class="label">${LABEL[f.color]}</div><div class="meta">${pct(f.p[f.color])} · ${wait}</div></button>`;
}

function forecastTile(date, eyebrow) {
  const off = officialColor(date);
  if (off) return `<button class="tile colored c-${off}" data-day="${date}"><div class="pill-orb"></div><div class="eyebrow">${eyebrow}</div><div class="label">${LABEL[off]}</div><div class="meta">${esc(fmt(date, { weekday: 'long', day: 'numeric' }))} · officiel</div></button>`;
  const f = forecastFor(date);
  if (!f) return `<div class="tile"><div class="eyebrow">${eyebrow}</div><div class="label muted">—</div></div>`;
  const sure = f.confidence >= 0.995;
  return `<button class="tile forecast c-${f.color}" data-day="${date}" style="--p:${Math.round(f.confidence * 100)}"><div class="pill-orb"></div><div class="eyebrow">${eyebrow} · prévision</div><div class="label">${LABEL[f.color]}</div><div class="meta">${esc(fmt(date, { weekday: 'long', day: 'numeric' }))} · ${sure ? 'certain' : pct(f.confidence)}</div></button>`;
}

function dayStrip(from) {
  const items = (state.data?.forecast || []).filter((f) => f.date >= from);
  if (!items.length) return '';
  return `<div class="strip">${items.map((f) => {
    const sure = f.confidence >= 0.995;
    return `<button class="daycard c-${f.color}" data-day="${f.date}" aria-label="${esc(fmtLong(f.date))} : ${LABEL[f.color]} ${pct(f.confidence)}">
      <span class="wd">${esc(fmt(f.date, { weekday: 'short' }).replace('.', ''))}</span><span class="dn">${esc(fmt(f.date, { day: 'numeric', month: 'short' }).replace('.', ''))}</span>
      <span class="ring ${sure ? 'sure' : ''}" style="--p:${Math.round(f.confidence * 100)}"></span>
      <span class="pct">${sure ? '✓' : pct(f.confidence)}</span><span class="lbl">${LABEL[f.color]}</span>
      ${bars3(f.p)}
    </button>`;
  }).join('')}</div>`;
}

function rings(counts) {
  const size = 150, cx = 75, rs = [62, 45, 28];
  const order = ['RED', 'WHITE', 'BLUE'];
  const arcs = order.map((c, i) => {
    const r = rs[i], L = 2 * Math.PI * r, f = Math.min(1, counts.used[c] / counts.quota[c]);
    return `<circle class="track" cx="${cx}" cy="${cx}" r="${r}" stroke="var(--${c.toLowerCase()})"/>
      <circle class="prog" cx="${cx}" cy="${cx}" r="${r}" stroke="var(--${c.toLowerCase()})" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - f)}" ${f === 0 ? 'opacity="0"' : ''}/>`;
  }).join('');
  return `<div class="rings"><svg viewBox="0 0 ${size} ${size}" role="img" aria-label="Jours utilisés : ${order.map((c) => `${LABEL[c]} ${counts.used[c]} sur ${counts.quota[c]}`).join(', ')}">${arcs}</svg></div>`;
}

function seasonCard(season, now) {
  const s = seasonById(season); if (!s) return '';
  const c = s.counts;
  const rows = ['RED', 'WHITE', 'BLUE'].map((k) => `<div class="legend-row c-${k}"><span class="n tnum"><span class="dot"></span>${c.remaining[k]}<small> / ${c.quota[k]}</small></span><span class="t">${LABEL[k].toLowerCase()}s restants · ${c.used[k]} passé${c.used[k] > 1 ? 's' : ''}</span></div>`).join('');
  // Fenêtre rouge (1er nov → 31 mars) sur la saison
  const st = seasonStart(season), len = diffDays(st, seasonEnd(season)) + 1;
  const w0 = diffDays(st, `${season.slice(0, 4)}-11-01`), w1 = diffDays(st, `${season.slice(5)}-03-31`) + 1;
  const pos = Math.min(len, Math.max(0, diffDays(st, now.date)));
  const inWin = pos >= w0 && pos < w1;
  const winTxt = pos < w0 ? `Rouges possibles dans ${w0 - pos} jours` : inWin ? `Période rouge : encore ${w1 - pos} jours` : 'Période rouge terminée';
  return `<div class="card">
    <div class="rings-card">${rings(c)}<div class="legend-rows">${rows}</div></div>
    <div class="win"><div style="font-size:13px" class="muted">${winTxt}</div>
      <div class="bar"><div class="w" style="left:${(w0 / len) * 100}%;width:${((w1 - w0) / len) * 100}%"></div><div class="now" style="left:${(pos / len) * 100}%"></div></div>
      <div class="row"><span>sept.</span><span>nov.</span><span>janv.</span><span>mars</span><span>mai</span><span>août</span></div>
    </div>
  </div>`;
}

function priceGrid(now) {
  const t = tariffAt(now.current.tempoDate || now.date); if (!t) return '';
  const cur = now.current;
  return `<div class="card"><div class="prices">
    <div class="h"></div><div class="h" style="text-align:right">Pleines</div><div class="h" style="text-align:right">Creuses</div>
    ${COLORS.map((c) => `<div class="k c-${c}"><span class="dot"></span>${LABEL[c]}</div>
      <div class="v ${cur.color === c && cur.period === 'HP' ? 'on' : ''}">${euro(t[c].HP)}</div>
      <div class="v ${cur.color === c && cur.period === 'HC' ? 'on' : ''}">${euro(t[c].HC)}</div>`).join('')}
  </div></div>
  <p class="caption">Prix TTC du kWh au ${fmtDay(t.from)}, identiques quelle que soit la puissance. Pleines 6 h–22 h, creuses 22 h–6 h.</p>`;
}

function statusLine() {
  const d = state.data; if (!d) return '';
  const st = d.status || {};
  const ok = st.rte?.ok || st.jourtempo?.ok;
  return `<p class="caption" style="text-align:center;margin-top:24px">${ok ? '●' : '⚠︎'} Mis à jour à ${hhmm(d.generated_at)} · Couleurs officielles RTE${st.rte?.ok === false && st.jourtempo?.ok ? ' (via Jour Tempo)' : ''}${state.error ? ' · hors ligne' : ''}</p>`;
}

// ——— vues ———
function viewToday() {
  const d = state.data;
  if (!d) return `<div class="large-title"><h1>Aujourd’hui</h1></div>${state.error ? `<div class="err">Impossible de charger les données (${esc(state.error)}).</div>` : '<div class="skeleton shimmer"></div>'}`;
  const now = d.now;
  const live = { ...now, date: parisParts().date };
  return `
  <header class="large-title"><div class="row"><div><h1>Aujourd’hui</h1><p>${esc(fmtLong(now.date))}</p></div>${now.today.color ? `<span class="badge c-${now.today.color}"><span class="dot"></span>${LABEL[now.today.color]}</span>` : ''}</div></header>
  ${hero(now)}
  <div class="duo">${tomorrowTile(now)}${forecastTile(addDays(now.date, 2), 'Après-demain')}</div>
  <div class="section-h"><h2>Les 2 semaines</h2><span class="aside">prévisions</span></div>
  ${dayStrip(addDays(now.date, 3))}
  <p class="caption">Consensus de notre modèle (<a href="#/reglages">Tempo maison</a>), de <a href="https://www.calendrier-tempo.fr" target="_blank" rel="noopener">Calendrier Tempo EDF</a>, d’<a href="https://open-dpe.fr/tempo-forecast/" target="_blank" rel="noopener">Open DPE</a>, des signaux PP de RTE et de l’historique depuis 2014. Seule la couleur publiée par RTE fait foi.</p>
  <div class="section-h"><h2>Saison ${seasonLabel(d.season)}</h2><a class="aside" href="#/calendrier">Calendrier ›</a></div>
  ${seasonCard(d.season, live)}
  <div class="section-h"><h2>Tarifs</h2><span class="aside">€/kWh</span></div>
  ${priceGrid(now)}
  ${statusLine()}`;
}

function monthGrid(y, m, season, today) {
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (weekday(first) + 6) % 7; // lundi = 0
  const redwin = m >= 11 || m <= 3;
  const s = seasonById(season);
  let used = { R: 0, W: 0 };
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<span class="cell-d empty"></span>';
  for (let d = 1; d <= days; d++) {
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const off = officialColor(iso);
    const cls = ['cell-d']; let style = '';
    let aria = fmtLong(iso);
    if (off) { cls.push('o', `c-${off}`); aria += ` : ${LABEL[off]}`; if (off === 'RED') used.R++; if (off === 'WHITE') used.W++; }
    else if (season === state.data.season) {
      const f = forecastFor(iso);
      if (f) { cls.push('f', `c-${f.color}`); style = `--p:${Math.round(f.confidence * 100)}`; aria += ` : prévision ${LABEL[f.color]} ${pct(f.confidence)}`; }
      else { const t = trendFor(iso); if (t && (t.RED > 0.04 || t.WHITE > 0.06)) { cls.push('t'); if (t.WHITE > t.RED * 2.5) cls.push('tw'); style = `--r:${t.RED};--w:${t.WHITE}`; aria += ` : tendance rouge ${pct(t.RED)}, blanc ${pct(t.WHITE)}`; } }
    }
    if (iso === today) cls.push('today');
    if (isHoliday(iso)) { cls.push('hol'); aria += ' (férié)'; }
    cells += `<button class="${cls.join(' ')}" style="${style}" data-day="${iso}" aria-label="${esc(aria)}">${d}</button>`;
  }
  const label = fmt(first, { month: 'long', year: 'numeric' });
  const info = [used.R ? `${used.R} rouge${used.R > 1 ? 's' : ''}` : '', used.W ? `${used.W} blanc${used.W > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  return `<section class="month ${redwin ? 'redwin' : ''}"><h3><span>${esc(label)}</span><small>${info || (redwin ? 'période rouge' : '')}</small></h3>
    <div class="grid">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => `<span class="wdh">${x}</span>`).join('')}${cells}</div></section>`;
}

function viewCalendar() {
  const d = state.data; if (!d) return viewToday();
  const season = state.calSeason || d.season;
  const s = seasonById(season);
  const ids = d.seasons.map((x) => x.id);
  const i = ids.indexOf(season);
  const c = s.counts;
  const len = diffDays(seasonStart(season), seasonEnd(season)) + 1;
  const today = parisParts().date;
  const y0 = +season.slice(0, 4);
  let months = '';
  for (let k = 0; k < 12; k++) { const m = ((8 + k) % 12) + 1; months += monthGrid(m >= 9 ? y0 : y0 + 1, m, season, today); }
  return `
  <div class="cal-head">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <button class="btn small secondary" data-season="${ids[i - 1] || ''}" ${i <= 0 ? 'disabled' : ''} aria-label="Saison précédente">‹</button>
      <div style="text-align:center"><div style="font-size:20px;font-weight:700" class="tnum">Saison ${seasonLabel(season)}</div><div class="muted" style="font-size:13px">1er sept. → 31 août${s.complete ? '' : ' · en cours'}</div></div>
      <button class="btn small secondary" data-season="${ids[i + 1] || ''}" ${i >= ids.length - 1 ? 'disabled' : ''} aria-label="Saison suivante">›</button>
    </div>
    <div class="stackbar" style="margin-top:12px" aria-label="Répartition">
      <i style="width:${(c.used.RED / len) * 100}%;background:var(--red)"></i><i style="width:${(c.used.WHITE / len) * 100}%;background:var(--white)"></i><i style="width:${(c.used.BLUE / len) * 100}%;background:var(--blue)"></i><i class="rest"></i>
    </div>
    <div class="legend">
      <span class="c-RED"><i class="sq"></i>${plural(c.used.RED, 'rouge')}</span><span class="c-WHITE"><i class="sq"></i>${plural(c.used.WHITE, 'blanc')}</span><span class="c-BLUE"><i class="sq"></i>${plural(c.used.BLUE, 'bleu')}</span>
      ${season === d.season ? `<span><i class="sq fc"></i>prévision</span><span style="gap:4px"><i class="dot" style="width:5px;height:5px;background:var(--red)"></i>tendance</span>` : ''}
    </div>
  </div>
  ${months}
  <p class="caption">Les jours rouges ne tombent qu’entre le 1er novembre et le 31 mars, du lundi au vendredi, hors fériés (et, depuis 2026, hors 24 et 31 décembre). Le point « tendance » indique la fréquence historique des jours rouges ou blancs à cette période.</p>`;
}

function cumulChart(mode) {
  const d = state.data;
  const W = 340, H = 180, P = { l: 26, r: 8, t: 8, b: 20 };
  const ch = mode === 'RED' ? 'R' : 'W';
  const quota = mode === 'RED' ? 22 : 43;
  const x0 = mode === 'RED' ? 61 : 0, x1 = mode === 'RED' ? 212 : 365; // nov→mars pour les rouges
  const sx = (i) => P.l + ((i - x0) / (x1 - x0)) * (W - P.l - P.r);
  const sy = (v) => H - P.b - (v / (quota * 1.05)) * (H - P.t - P.b);
  const series = d.seasons.map((s) => {
    let acc = 0; const pts = [];
    for (let i = 0; i < Math.min(s.str.length, x1 + 1); i++) { if (s.str[i] === ch) acc++; if (i >= x0) pts.push([i, acc]); }
    return { id: s.id, pts, complete: s.complete };
  });
  const comp = series.filter((s) => s.complete);
  const avg = [];
  for (let i = x0; i <= x1; i++) { const vals = comp.map((s) => s.pts.find((p) => p[0] === i)?.[1]).filter((v) => v != null); if (vals.length) avg.push([i, vals.reduce((a, b) => a + b, 0) / vals.length]); }
  const path = (pts) => pts.map((p, k) => `${k ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
  const cur = series.at(-1);
  const last = cur.pts.at(-1);
  const ticks = mode === 'RED' ? [[61, 'nov.'], [91, 'déc.'], [122, 'janv.'], [153, 'févr.'], [181, 'mars']] : [[0, 'sept.'], [61, 'nov.'], [122, 'janv.'], [181, 'mars'], [242, 'mai'], [303, 'juil.']];
  const yt = mode === 'RED' ? [0, 5, 10, 15, 22] : [0, 10, 20, 30, 43];
  const c = mode;
  return `<svg class="chart c-${c}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Jours ${LABEL[mode].toLowerCase()}s cumulés par saison">
    <g class="grid">${yt.map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${sy(v)}" y2="${sy(v)}"/>`).join('')}</g>
    <g class="axis">${yt.map((v) => `<text x="${P.l - 6}" y="${sy(v) + 3}" text-anchor="end">${v}</text>`).join('')}${ticks.map(([i, t]) => `<text x="${sx(i)}" y="${H - 5}" text-anchor="start">${t}</text>`).join('')}</g>
    ${comp.map((s) => `<path class="old" d="${path(s.pts)}"/>`).join('')}
    <path class="avg" d="${path(avg)}"/>
    ${cur.complete ? '' : `<path class="cur" stroke="var(--c)" d="${path(cur.pts)}"/>${last ? `<circle class="curdot" cx="${sx(last[0])}" cy="${sy(last[1])}" r="5" fill="var(--c)"/>` : ''}`}
  </svg>`;
}

function monthBars() {
  const comp = state.data.seasons.filter((s) => s.complete);
  const months = Array.from({ length: 12 }, () => ({ R: 0, W: 0 }));
  for (const s of comp) {
    const st = seasonStart(s.id);
    for (let i = 0; i < s.str.length; i++) { const ch = s.str[i]; if (ch !== 'R' && ch !== 'W') continue; const m = +addDays(st, i).slice(5, 7); months[(m + 3) % 12][ch] += 1; }
  }
  const n = comp.length || 1;
  const max = Math.max(...months.map((m) => (m.R + m.W) / n), 1);
  const lab = ['S', 'O', 'N', 'D', 'J', 'F', 'M', 'A', 'M', 'J', 'J', 'A'];
  return `<div class="card"><div class="mbars" role="img" aria-label="Moyenne de jours rouges et blancs par mois">${months.map((m) => `<div class="col"><i style="height:${(m.R / n / max) * 100}%;background:var(--red)"></i><i style="height:${(m.W / n / max) * 100}%;background:var(--white)"></i></div>`).join('')}</div>
    <div class="mlab">${lab.map((x) => `<span>${x}</span>`).join('')}</div>
    <div class="legend" style="justify-content:center"><span class="c-RED"><i class="sq"></i>rouges</span><span class="c-WHITE"><i class="sq"></i>blancs</span><span>moyenne par mois, ${n} saisons</span></div></div>`;
}

function barcode(s) {
  const y0 = +s.id.slice(0, 4);
  const st = seasonStart(s.id);
  const ML = ['S', 'O', 'N', 'D', 'J', 'F', 'M', 'A', 'M', 'J', 'J', 'A'];
  let html = '';
  for (let k = 0; k < 12; k++) {
    const m = ((8 + k) % 12) + 1, y = m >= 9 ? y0 : y0 + 1;
    const nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
    html += `<span class="m">${ML[k]}</span>`;
    for (let d = 1; d <= 31; d++) {
      if (d > nd) { html += '<i class="x"></i>'; continue; }
      const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const ch = s.str[diffDays(st, iso)] || '';
      html += `<i class="${ch === '-' ? '' : ch}"></i>`;
    }
  }
  return `<div class="barcode" role="img" aria-label="Saison ${seasonLabel(s.id)} : ${s.counts.used.RED} rouges, ${s.counts.used.WHITE} blancs">${html}</div>`;
}

function viewHistory() {
  const d = state.data; if (!d) return viewToday();
  const mode = state.histMode;
  const seasons = [...d.seasons].reverse();
  return `
  <header class="large-title"><h1>Historique</h1><p style="text-transform:none">${d.seasons.length} saisons, depuis ${seasonLabel(d.seasons[0].id)}</p></header>
  <div class="section-h"><h2>Au fil de la saison</h2></div>
  <div class="card">
    <div class="seg" role="group" aria-label="Couleur"><button data-hist="RED" aria-pressed="${mode === 'RED'}">Rouges cumulés</button><button data-hist="WHITE" aria-pressed="${mode === 'WHITE'}">Blancs cumulés</button></div>
    <div class="spacer"></div>${cumulChart(mode)}
    <div class="legend"><span><i class="dot" style="background:var(--${mode.toLowerCase()})"></i>${seasonLabel(d.season)}</span><span><i style="width:14px;border-top:1.5px dashed var(--label-2)"></i>moyenne</span><span><i style="width:14px;border-top:1.5px solid var(--label-4)"></i>saisons passées</span></div>
  </div>
  <div class="section-h"><h2>Par mois</h2></div>
  ${monthBars()}
  <div class="section-h"><h2>Saisons</h2></div>
  ${seasons.map((s) => `<article class="card season">
    <div class="top"><h3>${seasonLabel(s.id)}${s.complete ? '' : ' <span class="badge" style="margin-left:6px">en cours</span>'}</h3>
      <div class="counts"><span><b>${s.counts.used.RED}</b> R</span><span><b>${s.counts.used.WHITE}</b> W</span><span><b>${s.counts.used.BLUE}</b> B</span></div></div>
    ${barcode(s)}
    <div class="facts">
      ${s.facts.firstRed ? `<span class="badge">1er rouge <b>${fmtShort(s.facts.firstRed)}</b></span>` : ''}
      ${s.facts.lastRed && s.facts.lastRed !== s.facts.firstRed ? `<span class="badge">dernier <b>${fmtShort(s.facts.lastRed)}</b></span>` : ''}
      ${s.facts.maxRedStreak > 1 ? `<span class="badge">série max <b>${s.facts.maxRedStreak} rouges</b></span>` : ''}
      ${s.facts.lastWhite ? `<span class="badge">dernier blanc <b>${fmtShort(s.facts.lastWhite)}</b></span>` : ''}
    </div>
  </article>`).join('')}
  <p class="caption">Source : RTE, couleurs publiées depuis la saison 2014–2015. En 2019–2020, RTE n’a placé que 18 jours rouges (47 blancs).</p>`;
}

function accountSection() {
  if (state.user) {
    return `<div class="group">
      <div class="cell"><span class="ico" style="background:var(--accent)">✉︎</span><div class="grow"><div>${esc(state.user.email)}</div><div class="sub">Réglages synchronisés</div></div></div>
      <button class="cell" data-act="logout"><span class="grow" style="color:var(--accent)">Se déconnecter</span></button>
      <button class="cell" data-act="delete"><span class="grow" style="color:var(--red)">Supprimer mon compte</span></button>
    </div>`;
  }
  const step = state.authStep || 'email';
  if (step === 'code') {
    return `<form class="group" data-form="code">
      <div class="cell"><div class="grow"><div class="sub">Code envoyé à ${esc(state.authEmail)}</div><input inputmode="numeric" autocomplete="one-time-code" name="code" maxlength="6" placeholder="123456" aria-label="Code à 6 chiffres" required></div></div>
    </form>
    <div class="spacer"></div><button class="btn" data-act="verify">Valider</button>
    <div class="spacer"></div><button class="btn secondary" data-act="restart">Changer d’adresse</button>`;
  }
  return `<form class="group" data-form="email">
      <div class="cell"><input type="email" name="email" autocomplete="email" placeholder="vous@exemple.fr" aria-label="Adresse email" required value="${esc(state.authEmail || '')}"></div>
    </form>
    <div class="spacer"></div><button class="btn" data-act="request">Recevoir un code</button>`;
}

function viewSettings() {
  const d = state.data;
  const origin = location.origin;
  const st = d?.status || {};
  const stl = (k) => { const s = st[k]; if (!s) return '<span class="val">—</span>'; return s.ok ? `<span class="val">● ${hhmm(s.at)}</span>` : `<span class="val" style="color:var(--orange)">⚠︎ ${s.lastOk ? hhmm(s.lastOk) : 'erreur'}</span>`; };
  const palettes = [['classique', 'Classique', ['#0a84ff', '#f2f2f7', '#ff453a']], ['doux', 'Doux', ['#6aa8ff', '#ece9e2', '#ff7a6e']], ['neon', 'Néon', ['#00c8ff', '#e9f6ff', '#ff2d55']]];
  const integ = [
    ['Couleur en cours (JSON)', `${origin}/api/v1/now`],
    ['Version texte (écrans, ESP32)', `${origin}/api/v1/now?format=txt`],
    ['Calendrier à s’abonner', `webcal://${location.host}/calendar.ics`],
    ['Prévisions (JSON)', `${origin}/api/v1/forecast`],
    ['Saison complète (JSON)', `${origin}/api/v1/season`],
  ];
  return `
  <header class="large-title"><h1>Réglages</h1></header>
  <div class="section-h"><h2>Compte</h2></div>
  ${accountSection()}
  <p class="caption">Sans compte, tout reste sur cet appareil. Avec un compte (un code par email, pas de mot de passe), vos réglages vous suivent et vous pouvez recevoir des alertes.</p>

  <div class="section-h"><h2>Alertes email</h2></div>
  <div class="group">
    <label class="cell"><span class="ico" style="background:var(--red)"></span><span class="grow">La veille d’un jour rouge<div class="sub">Dès la publication par RTE</div></span><span class="switch"><input type="checkbox" data-alert="red" ${prefs.alerts?.red ? 'checked' : ''} ${state.user ? '' : 'disabled'}></span></label>
    <label class="cell"><span class="ico" style="background:var(--white)"></span><span class="grow">La veille d’un jour blanc</span><span class="switch"><input type="checkbox" data-alert="white" ${prefs.alerts?.white ? 'checked' : ''} ${state.user ? '' : 'disabled'}></span></label>
  </div>
  ${state.user ? '' : '<p class="caption">Connectez-vous pour activer les alertes.</p>'}

  <div class="section-h"><h2>Apparence</h2></div>
  <div class="palette-pick">${palettes.map(([id, name, sw]) => `<button data-palette="${id}" aria-pressed="${prefs.palette === id}"><span class="sw">${sw.map((c) => `<i style="background:${c}"></i>`).join('')}</span><span>${name}</span></button>`).join('')}</div>

  <div class="section-h"><h2>Énergie</h2></div>
  <div class="group"><a class="cell" href="/dashboard/"><span class="grow">Tableau de bord énergie<div class="sub">Linky, Gazpar et Tempo : consommation, coûts, comparaisons</div></span><span class="val">›</span></a></div>

  <div class="section-h"><h2>Intégrations</h2></div>
  <div class="group">${integ.map(([t, u]) => `<button class="cell" data-copy="${esc(u)}"><span class="grow">${t}<div class="sub mono">${esc(u.replace(/^https?:\/\//, ''))}</div></span><span class="val">Copier</span></button>`).join('')}</div>
  <p class="caption">Pour vos propres écrans, Raccourcis iOS, Home Assistant ou un ESP32. Accès libre, CORS ouvert. Le format texte renvoie <code>aujourd’hui;demain;période;couleur en cours;prix</code>.</p>

  <div class="section-h"><h2>Sources</h2></div>
  <div class="group">
    <a class="cell" href="https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/calendrier-des-offres-de-fourniture-de-type-tempo.html" target="_blank" rel="noopener"><span class="grow">RTE — couleurs officielles<div class="sub">Portail Services RTE · fait foi</div></span>${stl('rte')}</a>
    <a class="cell" href="https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/signaux-pp.html" target="_blank" rel="noopener"><span class="grow">RTE — signaux PP<div class="sub">Un jour PP est un jour rouge (depuis nov. 2026)</div></span>${stl('rte-pp')}</a>
    <a class="cell" href="https://jourtempo.fr/api/" target="_blank" rel="noopener"><span class="grow">Jour Tempo<div class="sub">Relais de secours · « RTE, via Jour Tempo »</div></span>${st.jourtempo ? stl('jourtempo') : '<span class="val">en réserve</span>'}</a>
    <a class="cell" href="https://github.com/vincent-bidaux/energie/blob/main/docs/MODELE.md" target="_blank" rel="noopener"><span class="grow">Tempo maison<div class="sub">Notre modèle · météo ECMWF via Open-Meteo, éCO2mix RTE</div></span>${stl('fc:tempo-maison')}</a>
    <a class="cell" href="https://www.calendrier-tempo.fr" target="_blank" rel="noopener"><span class="grow">Calendrier Tempo EDF<div class="sub">Prévisions J+15 · CC BY 4.0</div></span>${stl('fc:calendrier-tempo')}</a>
    <a class="cell" href="https://open-dpe.fr/tempo-forecast/" target="_blank" rel="noopener"><span class="grow">Open DPE<div class="sub">Prévisions ~J+9</div></span>${stl('fc:open-dpe')}</a>
  </div>
  <p class="caption">Tempo n’est affilié ni à EDF ni à RTE. Méthode, règles et crédits détaillés : <a href="https://github.com/vincent-bidaux/energie/blob/main/docs/TEMPO.md" target="_blank" rel="noopener">docs/TEMPO.md</a>.</p>

  ${modelSection()}

  <div class="section-h"><h2>Les règles en bref</h2></div>
  <div class="card prose">
    <ul>
      <li>Saison du <b>1er septembre au 31 août</b> : <b>300 bleus</b> (301 les années bissextiles), <b>43 blancs</b>, <b>22 rouges</b>.</li>
      <li>Une journée Tempo va de <b>6 h à 6 h</b> le lendemain. Heures creuses <b>22 h–6 h</b>.</li>
      <li><b>Dimanche</b> : toujours bleu. <b>Samedi</b> : bleu ou blanc.</li>
      <li><b>Rouge</b> : du 1er novembre au 31 mars, en semaine, jamais un jour férié, ni les 24 et 31 décembre (depuis nov. 2026).</li>
      <li>RTE publie la couleur du lendemain vers <b>10 h 30</b>. Depuis l’hiver 2026–2027, un jour de pointe (PP) du mécanisme de capacité est un jour rouge.</li>
    </ul>
  </div>
  <p class="caption" style="text-align:center;margin-top:24px">Tempo · <a href="https://github.com/vincent-bidaux/energie" target="_blank" rel="noopener">code source</a></p>`;
}

function modelSection() {
  const m = state.data?.meta?.model; if (!m?.skill) return '';
  const rows = ['1', '3', '5', '7'].filter((h) => m.skill[h]).map((h) => {
    const k = m.skill[h];
    return `<div class="k">J+${h}</div><div class="v">${esc(k.w)}</div><div class="v">${esc(k.r)}</div><div class="v">${k.fa}</div>`;
  }).join('');
  return `<div class="section-h"><h2>Notre modèle</h2></div>
  <div class="card prose">
    <p style="margin:0 0 10px">Tempo maison reproduit l’algorithme publié par RTE : il prévoit la consommation nette (consommation − éolien − solaire) avec 51 scénarios météo ECMWF, la ramène à l’échelle RTE et la compare aux seuils du jour, en tenant compte des jours restants.</p>
    <div class="prices" style="grid-template-columns:auto 1fr 1fr 1fr">
      <div class="h"></div><div class="h" style="text-align:right">Blancs vus</div><div class="h" style="text-align:right">Rouges vus</div><div class="h" style="text-align:right">Fausses alertes</div>
      ${rows}
    </div>
  </div>
  <p class="caption">Test sur les hivers 2024–25 et 2025–26 (nov. → mars), avec les prévisions météo archivées et un modèle entraîné sur les années précédentes. Entraîné jusqu’au ${fmtDay(m.trainedThrough)}. <a href="https://github.com/vincent-bidaux/energie/blob/main/docs/MODELE.md" target="_blank" rel="noopener">Méthode</a>. Météo : <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0), consommation : RTE éCO2mix.</p>`;
}

// ——— feuille de détail ———
function openDay(date) {
  const off = officialColor(date);
  const f = forecastFor(date);
  const t = !off && !f ? trendFor(date) : null;
  const tariff = tariffAt(date);
  const srcNames = state.data?.meta?.sources?.forecasts || {};
  const pp = state.data?.pp?.[date];
  let body = `<div class="eyebrow">${off ? 'Couleur officielle' : f ? 'Prévision' : t ? 'Tendance historique' : ''}</div><h2 id="sheet-title">${esc(fmtLong(date))}</h2>`;
  if (off) {
    body += `<div class="tile colored c-${off}" style="min-height:110px;margin-top:12px"><div class="pill-orb"></div><div class="eyebrow">${date === parisParts().date ? 'Aujourd’hui' : date < parisParts().date ? 'Passé' : 'Publié par RTE'}</div><div class="label">${LABEL[off]}</div></div>`;
    if (state.data.fallbacks?.includes(date)) body += '<p class="caption">Couleur fixée par la procédure de secours de RTE.</p>';
  } else if (f) {
    body += `<p class="muted" style="margin:6px 0 0;font-size:15px">${f.reason ? esc(f.reason) : f.basis === 'consensus' ? 'Moyenne pondérée des prévisionnistes et de l’historique, filtrée par les règles Tempo.' : ''}</p>`;
    body += COLORS.map((c) => `<div class="probrow c-${c}"><span>${LABEL[c]}</span><span class="track"><i style="width:${f.p[c] * 100}%"></i></span><span class="pv">${pct(f.p[c])}</span></div>`).join('');
    const src = Object.entries(f.sources || {});
    if (src.length || f.history) {
      body += '<h3>Par source</h3>';
      for (const [k, v] of src) body += `<div class="srcline"><span class="dot c-${v.color}"></span><span class="grow">${esc(srcNames[k]?.name || k)}</span><span class="mini">${bars3(v.p)}</span></div>`;
      if (f.history) body += `<div class="srcline"><span class="dot c-${COLORS.reduce((a, b) => (f.history[b] > f.history[a] ? b : a))}"></span><span class="grow">Historique 2014 → 2026</span><span class="mini">${bars3(f.history)}</span></div>`;
      const own = f.sources?.['tempo-maison']?.info;
      if (own) body += tensionGauge(own, date);
    }
  } else if (t) {
    body += COLORS.filter((c) => c !== 'BLUE').map((c) => `<div class="probrow c-${c}"><span>${LABEL[c]}</span><span class="track"><i style="width:${t[c] * 100}%"></i></span><span class="pv">${pct(t[c])}</span></div>`).join('');
    body += '<p class="caption">Fréquence de cette couleur autour de cette date lors des saisons passées, pour le même type de jour. Ce n’est pas une prévision.</p>';
  } else {
    body += '<p class="muted">Pas de donnée pour ce jour.</p>';
  }
  if (pp != null) body += `<p style="margin-top:12px"><span class="badge ${pp ? 'red' : ''}">${pp ? 'Jour PP annoncé par RTE' : 'RTE : pas de jour PP'}</span></p>`;
  const show = off || f?.color;
  if (tariff && show) body += `<div class="card" style="background:var(--card-2);margin-top:16px"><div class="prices" style="grid-template-columns:1fr 1fr"><div class="h">Pleines 6 h–22 h</div><div class="h" style="text-align:right">Creuses 22 h–6 h</div><div class="v on" style="text-align:left">${euro(tariff[show].HP)}</div><div class="v on">${euro(tariff[show].HC)}</div></div></div>`;
  $('#sheet-body').innerHTML = body;
  $('#sheet').hidden = false;
}
/** Jauge « tension » de notre modèle : indice RTE prévu (C_std) face aux seuils blanc et rouge */
function tensionGauge(i, date) {
  const redOk = weekday(date) > 0 && weekday(date) < 6 && (+date.slice(5, 7) >= 11 || +date.slice(5, 7) <= 3) && !isHoliday(date);
  const max = Math.max(2.4, i.cstdHi + 0.2, i.red + 0.4), min = Math.min(0, i.cstdLo - 0.2);
  const x = (v) => `${((v - min) / (max - min)) * 100}%`;
  const wz = `left:${x(i.white)};width:calc(${x(redOk ? i.red : max)} - ${x(i.white)})`;
  return `<h3>Pourquoi, selon notre modèle</h3>
  <div class="gauge" role="img" aria-label="Indice prévu ${i.cstd}, seuil blanc ${i.white}, seuil rouge ${i.red}">
    <div class="gtrack"><i class="zw" style="${wz}"></i>${redOk ? `<i class="zr" style="left:${x(i.red)};right:0"></i>` : ''}
      <i class="grange" style="left:${x(i.cstdLo)};width:calc(${x(i.cstdHi)} - ${x(i.cstdLo)})"></i><i class="gdot" style="left:${x(i.cstd)}"></i></div>
    <div class="gticks"><span style="left:${x(i.white)}">blanc ${String(i.white).replace('.', ',')}</span>${redOk ? `<span style="left:${x(i.red)}">rouge ${String(i.red).replace('.', ',')}</span>` : ''}</div>
  </div>
  <p class="caption">Consommation nette prévue (conso − éolien − solaire) : <b>${(i.net / 1000).toFixed(1).replace('.', ',')} GW</b> (${(i.netLo / 1000).toFixed(0)}–${(i.netHi / 1000).toFixed(0)} GW). Ramenée à l’échelle RTE, elle donne un indice de <b>${String(i.cstd).replace('.', ',')}</b> à comparer aux seuils du jour, qui baissent au fil de la saison et remontent quand il reste beaucoup de jours à placer. ${i.members} scénarios météo ECMWF.</p>`;
}

function closeSheet() { $('#sheet').hidden = true; }

// ——— routage ———
const routes = { '': ['today', viewToday], calendrier: ['calendar', viewCalendar], historique: ['history', viewHistory], reglages: ['settings', viewSettings] };
let lastRoute = null;
function render() {
  const key = location.hash.replace(/^#\/?/, '').split('?')[0];
  const [tab, fn] = routes[key] || routes[''];
  const changed = lastRoute !== key;
  view.innerHTML = fn();
  if (changed) { view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); window.scrollTo({ top: 0 }); }
  lastRoute = key;
  document.querySelectorAll('.tabbar a').forEach((a) => a.setAttribute('aria-selected', String(a.dataset.tab === tab)));
  if (tab === 'calendar' && changed) {
    const t = view.querySelector('.cell-d.today');
    if (t) requestAnimationFrame(() => t.scrollIntoView({ block: 'center' }));
  }
}
window.addEventListener('hashchange', () => { closeSheet(); render(); });

// ——— interactions ———
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-day],[data-season],[data-hist],[data-palette],[data-copy],[data-act],[data-close]');
  if (!el) return;
  if (el.dataset.close != null) return closeSheet();
  if (el.dataset.day) return openDay(el.dataset.day);
  if (el.dataset.season) { state.calSeason = el.dataset.season; lastRoute = null; return render(); }
  if (el.dataset.hist) { state.histMode = el.dataset.hist; return render(); }
  if (el.dataset.palette) { savePrefs({ palette: el.dataset.palette }); return render(); }
  if (el.dataset.copy) {
    try { await navigator.clipboard.writeText(el.dataset.copy); toast('Lien copié'); } catch { toast(el.dataset.copy); }
    return;
  }
  const act = el.dataset.act;
  if (act === 'request') {
    const email = view.querySelector('input[name=email]')?.value.trim();
    if (!email) return;
    el.disabled = true;
    try { await api('/api/auth/request', { method: 'POST', body: { email } }); state.authEmail = email; state.authStep = 'code'; render(); view.querySelector('input[name=code]')?.focus(); }
    catch (err) { el.disabled = false; toast(err.message === 'rate_limited' ? `Patientez ${err.data?.retryAfter || 30} s` : err.message === 'invalid_email' ? 'Adresse invalide' : 'Envoi impossible'); }
  }
  if (act === 'verify') verify();
  if (act === 'restart') { state.authStep = 'email'; render(); }
  if (act === 'logout') { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); state.user = null; render(); toast('Déconnecté'); }
  if (act === 'delete') {
    if (!confirm('Supprimer définitivement votre compte et vos réglages synchronisés ?')) return;
    await api('/api/me', { method: 'DELETE' }).catch(() => {}); state.user = null; render(); toast('Compte supprimé');
  }
});
document.addEventListener('change', (e) => {
  const a = e.target.closest('[data-alert]');
  if (a) savePrefs({ alerts: { ...prefs.alerts, [a.dataset.alert]: a.checked } });
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.dataset.form === 'email') view.querySelector('[data-act=request]')?.click();
  if (e.target.dataset.form === 'code') verify();
});
document.addEventListener('input', (e) => { if (e.target.name === 'code' && e.target.value.replace(/\D/g, '').length === 6) verify(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

let verifying = false;
async function verify() {
  const code = view.querySelector('input[name=code]')?.value.replace(/\D/g, '');
  if (!code || code.length !== 6 || verifying) return;
  verifying = true;
  try {
    const r = await api('/api/auth/verify', { method: 'POST', body: { email: state.authEmail, code } });
    state.user = r.user; state.authStep = 'email';
    await syncPrefs();
    render(); toast('Connecté');
  } catch (err) {
    toast(err.message === 'invalid_code' ? `Code incorrect (${err.data?.attemptsLeft ?? '?'} essais)` : err.message === 'expired' ? 'Code expiré' : err.message === 'too_many_attempts' ? 'Trop d’essais, redemandez un code' : 'Erreur');
  } finally { verifying = false; }
}

async function syncPrefs() {
  try {
    const r = await api('/api/prefs');
    if (r.prefs && (r.prefs.updatedAt || 0) > (prefs.updatedAt || 0)) { prefs = { ...defaults, ...r.prefs }; localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); applyPrefs(); }
    else pushPrefs();
  } catch {}
}

// ——— démarrage ———
applyPrefs();
render();
load();
api('/api/me').then(async (r) => { state.user = r.user; await syncPrefs(); render(); }).catch(() => {});

// Rafraîchissement : toutes les 5 min, chaque minute autour de l'annonce RTE si demain est inconnu
setInterval(() => {
  const p = parisParts();
  const waiting = state.data && !state.data.now?.tomorrow?.color && p.h >= 10 && p.h < 13;
  if (document.visibilityState === 'visible' && (waiting || p.m % 5 === 0)) load({ silent: true });
  else if (lastRoute === '') render(); // met à jour l'heure et la jauge
}, 60e3);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load({ silent: true }); });
