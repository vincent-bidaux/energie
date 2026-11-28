// Couleurs Tempo pour le tableau de bord, lues dans l'instantané de l'app Tempo.
import { getMeta } from '../ingest.js';
import { FROM_CHAR, addDays, diffDays, seasonStart, seasonOf, allowedColors, weekday } from '../rules.js';

/** Retourne { colorOf(date) → 'BLUE'|'WHITE'|'RED'|null, today, tomorrow, snap } */
export async function tempoColors(env) {
  let snap = null;
  try { snap = JSON.parse((await getMeta(env, 'snapshot')) || 'null'); } catch { snap = null; }
  const seasons = new Map((snap?.seasons || []).map((s) => [s.id, s]));
  const official = snap?.official || {};
  const cache = new Map();
  function colorOf(date) {
    if (cache.has(date)) return cache.get(date);
    let c = official[date] || null;
    if (!c) {
      const s = seasons.get(seasonOf(date));
      if (s) c = FROM_CHAR[s.str[diffDays(seasonStart(s.id), date)]] || null;
    }
    cache.set(date, c);
    return c;
  }
  return { colorOf, snap };
}

/** Couleurs fictives plausibles (aperçu sans données Tempo, ex. en local) */
export function fakeColorOf(seed = 7) {
  return (date) => {
    const allowed = allowedColors(date);
    const m = +date.slice(5, 7);
    let h = seed;
    for (const ch of date) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const r = (h % 1000) / 1000;
    const winter = m >= 11 || m <= 3;
    if (allowed.includes('RED') && winter && r < 0.17) return 'RED';
    if (allowed.includes('WHITE') && r > (winter ? 0.8 : 0.95) && weekday(date) !== 0) return 'WHITE';
    return 'BLUE';
  };
}
export { addDays };
