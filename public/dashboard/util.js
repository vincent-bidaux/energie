// Outils : dates, formats, agrégats sur les séries journalières du tableau de bord.

// ——— Dates (chaînes ISO, arithmétique UTC) ———
export const toUTC = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromUTC(toUTC(iso) + n * 864e5);
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
export const weekday = (iso) => new Date(toUTC(iso)).getUTCDay();
export const monthKey = (iso) => iso.slice(0, 7);
export const addMonths = (ym, n) => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; const d = new Date(Date.UTC(y, m, 1)); return d.toISOString().slice(0, 7); };
export const monthEnd = (ym) => addDays(`${addMonths(ym, 1)}-01`, -1);
export const daysInMonth = (ym) => +monthEnd(ym).slice(8, 10);
/** Lundi de la semaine */
export const weekStart = (iso) => addDays(iso, -((weekday(iso) + 6) % 7));
export const isWeekend = (iso) => { const w = weekday(iso); return w === 0 || w === 6; };
const TZ = 'Europe/Paris';
export function parisToday() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute };
}
/** Saison de chauffe : octobre → septembre suivant (id = année de début) */
export const heatingSeason = (iso) => (+iso.slice(5, 7) >= 9 ? +iso.slice(0, 4) : +iso.slice(0, 4) - 1);

// ——— Formats ———
const nf = (d) => new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const NF = new Map();
export const num = (x, d = 0) => { if (x == null || !Number.isFinite(x)) return '—'; if (!NF.has(d)) NF.set(d, nf(d)); return NF.get(d).format(x); };
/** kWh avec précision adaptée */
export const kwh = (x) => (x == null ? '—' : num(x, Math.abs(x) < 10 ? 1 : 0));
export const eur = (x, d) => (x == null ? '—' : `${num(x, d ?? (Math.abs(x) < 100 ? 2 : 0))} €`);
export const pct = (x) => (x == null || !Number.isFinite(x) ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${num(Math.abs(x) * 100, Math.abs(x) < 0.1 ? 1 : 0)} %`);
export const temp = (x) => (x == null ? '—' : `${num(x, 1)} °C`);
export const watts = (w) => (w == null ? '—' : w >= 1000 ? `${num(w / 1000, 1)} kW` : `${num(w)} W`);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_S = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const DAYS_S = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
export const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
export const monthName = (m) => MONTHS[m - 1];
export const monthShort = (m) => MONTHS_S[m - 1];
export const dayName = (iso) => DAYS[weekday(iso)];
export const dayShort = (iso) => DAYS_S[weekday(iso)];
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** « samedi 28 novembre » (+ année si différente de l'année courante) */
export function fmtDate(iso, { year = 'auto', weekday: wd = true } = {}) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
  const showYear = year === true || (year === 'auto' && y !== +parisToday().date.slice(0, 4));
  return `${wd ? `${dayName(iso)} ` : ''}${d === 1 ? '1er' : d} ${MONTHS[m - 1]}${showYear ? ` ${y}` : ''}`;
}
export const fmtShort = (iso) => `${+iso.slice(8, 10)} ${MONTHS_S[+iso.slice(5, 7) - 1]}`;
export const fmtMonth = (ym, year = true) => `${MONTHS[+ym.slice(5, 7) - 1]}${year ? ` ${ym.slice(0, 4)}` : ''}`;
export function relDay(iso, today) {
  const n = diffDays(iso, today);
  if (n === 0) return 'aujourd’hui';
  if (n === 1) return 'hier';
  if (n === 2) return 'avant-hier';
  return fmtDate(iso);
}
export const hhmm = (ts) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
export const slotLabel = (i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;

// ——— Séries ———
/**
 * Accès aux séries journalières de l'API (unités entières) en unités d'affichage :
 *   e, hp, hc : kWh · ec, gc : € · g : kWh · t : °C · b : W · pm : VA
 */
export class Series {
  constructor(D) {
    this.D = D;
    this.start = D.start; this.end = D.end; this.n = D.days.e.length;
    const S = { e: 1e3, hp: 1e3, hc: 1e3, g: 1e3, ec: 100, gc: 100, t: 10, b: 1, pm: 1 };
    this.scale = S;
  }
  i(date) { return diffDays(this.start, date); }
  has(date) { const i = this.i(date); return i >= 0 && i < this.n; }
  get(key, date) {
    const i = this.i(date);
    if (i < 0 || i >= this.n) return null;
    const v = this.D.days[key][i];
    return v == null ? null : v / this.scale[key];
  }
  color(date) { const i = this.i(date); const c = i >= 0 && i < this.n ? this.D.days.col[i] : '-'; return c === 'B' ? 'BLUE' : c === 'W' ? 'WHITE' : c === 'R' ? 'RED' : null; }
  est(date) { const i = this.i(date); return this.D.days.est[i] === 1; }
  /** Somme sur [from, to] (bornes incluses) : { sum, n, days } — n = jours renseignés */
  sum(key, from, to) {
    let s = 0, n = 0;
    const a = Math.max(0, this.i(from)), b = Math.min(this.n - 1, this.i(to));
    const arr = this.D.days[key], k = this.scale[key];
    for (let i = a; i <= b; i++) if (arr[i] != null) { s += arr[i] / k; n++; }
    return { sum: n ? s : null, n, days: diffDays(from, to) + 1 };
  }
  avg(key, from, to) { const r = this.sum(key, from, to); return r.n ? r.sum / r.n : null; }
  max(key, from, to) {
    let best = null, at = null;
    const a = Math.max(0, this.i(from)), b = Math.min(this.n - 1, this.i(to));
    for (let i = a; i <= b; i++) { const v = this.D.days[key][i]; if (v != null && (best == null || v > best)) { best = v; at = addDays(this.start, i); } }
    return best == null ? null : { value: best / this.scale[key], date: at };
  }
  median(key, from, to) {
    const a = Math.max(0, this.i(from)), b = Math.min(this.n - 1, this.i(to));
    const v = this.D.days[key].slice(a, b + 1).filter((x) => x != null).sort((x, y) => x - y);
    return v.length ? v[v.length >> 1] / this.scale[key] : null;
  }
  values(key, from, to) {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(this.get(key, d));
    return out;
  }
  /** Dernière date renseignée d'une série */
  last(key) { const arr = this.D.days[key]; for (let i = this.n - 1; i >= 0; i--) if (arr[i] != null) return addDays(this.start, i); return null; }
  first(key) { const arr = this.D.days[key]; for (let i = 0; i < this.n; i++) if (arr[i] != null) return addDays(this.start, i); return null; }
}

/** Prix du gaz en vigueur (périodes des réglages) */
export function gasAboAt(D, date) {
  const ps = [...(D.abo?.gas || [])].sort((a, b) => (a.from < b.from ? 1 : -1));
  return (ps.find((p) => date >= p.from) || ps.at(-1) || { abo: 0 }).abo || 0;
}
/** Coût total (énergie + abonnement au prorata des jours renseignés) */
export function costElec(S, from, to) {
  const c = S.sum('ec', from, to);
  if (c.sum == null) return null;
  return c.sum + (S.D.abo.elec / 365) * c.n;
}
export function costGas(S, from, to) {
  const c = S.sum('gc', from, to);
  if (c.sum == null) return null;
  let abo = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (S.get('g', d) != null) abo += gasAboAt(S.D, d) / 365;
  return c.sum + abo;
}
export const delta = (a, b) => (a == null || b == null || !b ? null : (a - b) / b);

/** Régression linéaire simple y = a + b·x */
export function linreg(pts) {
  const n = pts.length;
  if (n < 8) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const a = (sy - b * sx) / n;
  return Number.isFinite(a) && Number.isFinite(b) ? { a, b } : null;
}
export const dju = (t, base) => (t == null ? null : Math.max(0, base - t));
