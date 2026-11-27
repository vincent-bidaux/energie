// Règles officielles de l'option Tempo — voir docs/TEMPO.md pour les sources.
// Couleurs internes : 'BLUE' | 'WHITE' | 'RED' (nomenclature RTE).

export const COLORS = ['BLUE', 'WHITE', 'RED'];
export const QUOTA = { BLUE: 300, WHITE: 43, RED: 22 }; // 301 bleus les années bissextiles
export const LABEL = { BLUE: 'Bleu', WHITE: 'Blanc', RED: 'Rouge' };
export const CHAR = { BLUE: 'B', WHITE: 'W', RED: 'R' };
export const FROM_CHAR = { B: 'BLUE', W: 'WHITE', R: 'RED' };

const TZ = 'Europe/Paris';
const dtf = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Date/heure à Paris : { date:'YYYY-MM-DD', hour, minute } */
export function parisNow(ts = Date.now()) {
  const p = Object.fromEntries(dtf.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

// Arithmétique de dates sur des chaînes ISO (en UTC pur, pas de fuseau)
export const toUTC = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromUTC(toUTC(iso) + n * 864e5);
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
export const weekday = (iso) => new Date(toUTC(iso)).getUTCDay(); // 0 = dimanche

/** Saison Tempo : du 1er septembre au 31 août */
export function seasonOf(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7);
  const start = m >= 9 ? y : y - 1;
  return `${start}-${start + 1}`;
}
export const seasonStart = (s) => `${s.slice(0, 4)}-09-01`;
export const seasonEnd = (s) => `${s.slice(5, 9)}-08-31`;
export const seasonLength = (s) => diffDays(seasonStart(s), seasonEnd(s)) + 1;
export const FIRST_SEASON = '2014-2015';
export function seasonsUntil(current) {
  const out = [];
  for (let y = +FIRST_SEASON.slice(0, 4); y <= +current.slice(0, 4); y++) out.push(`${y}-${y + 1}`);
  return out;
}

/** Dimanche de Pâques (algorithme de Meeus/Jones/Butcher) */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const holidayCache = new Map();
/** Jours fériés nationaux (métropole) */
export function holidays(y) {
  if (holidayCache.has(y)) return holidayCache.get(y);
  const e = easter(y);
  const set = new Set([
    `${y}-01-01`, addDays(e, 1), `${y}-05-01`, `${y}-05-08`, addDays(e, 39), addDays(e, 50),
    `${y}-07-14`, `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-25`,
  ]);
  holidayCache.set(y, set);
  return set;
}
export const isHoliday = (iso) => holidays(+iso.slice(0, 4)).has(iso);

/** Fenêtre des jours rouges : 1er novembre → 31 mars */
export function inRedWindow(iso) {
  const m = +iso.slice(5, 7);
  return m >= 11 || m <= 3;
}

/**
 * Couleurs possibles pour une date, d'après les règles (sans tenir compte des quotas).
 * - dimanche : toujours bleu
 * - samedi : bleu ou blanc
 * - rouge : 1er nov → 31 mars, lundi → vendredi, hors jours fériés
 *   et, depuis le 1er novembre 2026 (délibération CRE du 21/10/2026), hors 24 et 31 décembre
 */
export function allowedColors(iso) {
  const wd = weekday(iso);
  if (wd === 0) return ['BLUE'];
  const md = iso.slice(5);
  const redOk = wd !== 6 && inRedWindow(iso) && !isHoliday(iso)
    && !(iso >= '2026-11-01' && (md === '12-24' || md === '12-31'));
  return redOk ? COLORS : ['BLUE', 'WHITE'];
}

/** Type de jour pour les statistiques historiques */
export function dayClass(iso) {
  const wd = weekday(iso);
  if (wd === 0) return 'sun';
  if (isHoliday(iso)) return 'hol';
  if (wd === 6) return 'sat';
  return 'wk';
}

/** Compteurs d'une saison à partir de sa chaîne compacte */
export function countsFromString(str, season) {
  const used = { BLUE: 0, WHITE: 0, RED: 0 };
  for (const ch of str) if (FROM_CHAR[ch]) used[FROM_CHAR[ch]]++;
  const len = seasonLength(season);
  const quota = { BLUE: len - QUOTA.WHITE - QUOTA.RED, WHITE: QUOTA.WHITE, RED: QUOTA.RED };
  const remaining = Object.fromEntries(COLORS.map((c) => [c, Math.max(0, quota[c] - used[c])]));
  return { used, quota, remaining };
}

// Heures pleines 6h–22h, heures creuses 22h–6h. La journée Tempo va de 6h à 6h le lendemain.
export function tempoPeriod(hour) {
  return hour >= 6 && hour < 22 ? 'HP' : 'HC';
}
/** Date de la journée Tempo active (avant 6h, c'est encore la journée de la veille) */
export function activeTempoDate(paris) {
  return paris.hour < 6 ? addDays(paris.date, -1) : paris.date;
}
