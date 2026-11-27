// Prévision « consensus » : règles officielles + signaux PP RTE + prévisionnistes externes
// + tendance historique (2014 → saison précédente). Fonctions pures, testables.
import {
  COLORS, FROM_CHAR, addDays, allowedColors, dayClass, diffDays, seasonOf, seasonStart, seasonEnd,
} from './rules.js';
import { normalize } from './sources.js';

const WINDOW = 10; // ± jours autour de la même date pour la tendance historique

// Tunnel mensuel des jours rouges cumulés depuis le 1er novembre (méthode PP, RTE, note du 18/11/2026),
// applicable depuis la saison 2026-2027 : maximum à la fin de chaque mois.
export const RED_TUNNEL_MAX = { 11: 3, 12: 6, 1: 19, 2: 22, 3: 22 };
export const RED_TUNNEL_MIN = { 11: 0, 12: 6, 1: 13, 2: 20, 3: 22 };
export const RED_GUIDE = { 11: 1, 12: 6, 1: 16, 2: 21, 3: 22 }; // courbe guide (cumul fin de mois)
const MONTH_ORDER = [11, 12, 1, 2, 3];

/** Statistiques historiques : stats[class][offset] = {BLUE,WHITE,RED} (offset = jours depuis le 1er sept.) */
export function buildHistoryStats(seasons) {
  const stats = {};
  for (const { id, str, complete } of seasons) {
    if (!complete) continue;
    const start = seasonStart(id);
    for (let i = 0; i < str.length; i++) {
      const c = FROM_CHAR[str[i]];
      if (!c) continue;
      const cls = dayClass(addDays(start, i));
      const off = Math.min(i, 364);
      (stats[cls] ||= Array.from({ length: 365 }, () => ({ BLUE: 0, WHITE: 0, RED: 0 })))[off][c]++;
    }
  }
  return stats;
}

export function historicalP(stats, iso) {
  const cls = dayClass(iso);
  const arr = stats[cls] || stats.wk;
  if (!arr) return null;
  const off = Math.min(diffDays(seasonStart(seasonOf(iso)), iso), 364);
  const acc = { BLUE: 0.5, WHITE: 0.5, RED: 0.5 };
  for (let k = off - WINDOW; k <= off + WINDOW; k++) {
    const s = arr[Math.max(0, Math.min(364, k))];
    for (const c of COLORS) acc[c] += s[c];
  }
  return normalize(acc);
}

function mask(p, allowed) {
  const out = { BLUE: 0, WHITE: 0, RED: 0 };
  for (const c of allowed) out[c] = p[c] || 0;
  return normalize(out);
}
const argmax = (p) => COLORS.reduce((a, b) => (p[b] > p[a] ? b : a), 'BLUE');
const r2 = (p) => Object.fromEntries(COLORS.map((c) => [c, Math.round(p[c] * 1000) / 1000]));

/**
 * @param {object} o
 * @param {string} o.today            date Paris
 * @param {Record<string,string>} o.official  date → couleur publiée
 * @param {Record<string,boolean>} o.pp       date → jour PP annoncé
 * @param {Record<string,Record<string,{color,p,note}>>} o.sources  source → date → prévision
 * @param {Record<string,number>} o.weights   source → poids
 * @param {object} o.stats            buildHistoryStats(...)
 * @param {{BLUE,WHITE,RED}} o.remaining  jours restants (saison en cours)
 * @param {number} o.horizon          nb de jours de prévision détaillée
 */
export function buildForecast({ today, official, pp, sources, weights, stats, remaining, horizon = 15 }) {
  const days = [];
  const trend = [];
  const season = seasonOf(today);
  const end = seasonEnd(season);
  // On décompte les rouges/blancs prévus pour ne pas dépasser les quotas restants
  const left = { ...remaining };
  const tunnel = season >= '2026-2027';
  let redsSoFar = 22 - (remaining.RED ?? 22); // rouges déjà publiés (y compris demain s'il est connu)
  let expRed = redsSoFar; // espérance du nombre de rouges cumulés
  for (let i = 1; addDays(today, i) <= end; i++) {
    const d = addDays(today, i);
    if (official[d]) continue; // déjà publié (et déjà déduit des compteurs restants)
    let allowed = allowedColors(d);
    if (left.RED <= 0) allowed = allowed.filter((c) => c !== 'RED');
    if (left.WHITE <= 0) allowed = allowed.filter((c) => c !== 'WHITE');
    let tunnelCap = false;
    if (tunnel && allowed.includes('RED')) {
      const max = RED_TUNNEL_MAX[+d.slice(5, 7)];
      if (max != null && redsSoFar >= max) { allowed = allowed.filter((c) => c !== 'RED'); tunnelCap = true; }
    }
    if (!allowed.length) allowed = ['BLUE'];
    const hist = stats ? historicalP(stats, d) : null;

    if (i > horizon) {
      const p = mask(hist || { BLUE: 1, WHITE: 0, RED: 0 }, allowed);
      trend.push({ d, p, redOk: allowed.includes('RED') });
      continue;
    }

    const perSource = {};
    let acc = { BLUE: 0, WHITE: 0, RED: 0 }, wsum = 0;
    for (const [src, byDate] of Object.entries(sources || {})) {
      const f = byDate?.[d];
      if (!f) continue;
      const wv = weights?.[src];
      const w = typeof wv === 'function' ? wv(i) : wv ?? 0.3;
      perSource[src] = { color: f.color, p: r2(mask(f.p, COLORS)), ...(f.info ? { info: f.info } : {}) };
      for (const c of COLORS) acc[c] += w * f.p[c];
      wsum += w;
    }
    const histW = wsum ? 0.2 : 1;
    if (hist) { for (const c of COLORS) acc[c] += histW * hist[c]; wsum += histW; }

    let p, basis, reason;
    if (allowed.length === 1) {
      p = { BLUE: 0, WHITE: 0, RED: 0, [allowed[0]]: 1 };
      basis = 'rule';
      reason = dayClass(d) === 'sun' ? 'Dimanche : toujours bleu' : 'Quotas épuisés : forcément bleu';
    } else if (pp?.[d] === true && allowed.includes('RED')) {
      p = { BLUE: 0.01, WHITE: 0.02, RED: 0.97 };
      basis = 'pp';
      reason = 'RTE a annoncé un jour de pointe (PP) : un jour PP est un jour rouge Tempo, et une décision PP n’est jamais annulée';
    } else if (wsum) {
      p = mask({ BLUE: acc.BLUE / wsum, WHITE: acc.WHITE / wsum, RED: acc.RED / wsum }, allowed);
      basis = Object.keys(perSource).length ? 'consensus' : 'trend';
      reason = basis === 'trend' ? 'Tendance historique uniquement' : null;
      if (!allowed.includes('RED')) reason = reason || (dayClass(d) === 'sat' ? 'Samedi : jamais rouge' : dayClass(d) === 'hol' ? 'Jour férié : jamais rouge' : tunnelCap ? `Plafond du mois atteint (${RED_TUNNEL_MAX[+d.slice(5, 7)]} rouges cumulés max.) : pas de rouge` : null);
    } else {
      p = mask({ BLUE: 1, WHITE: 0, RED: 0 }, allowed);
      basis = 'rule';
      reason = null;
    }
    const color = argmax(p);
    if (color !== 'BLUE') left[color] = Math.max(0, left[color] - 1);
    if (color === 'RED') redsSoFar++;
    expRed += p.RED;
    days.push({ date: d, color, p: r2(p), confidence: Math.round(p[color] * 100) / 100, basis, reason, sources: perSource, ...(hist ? { history: r2(mask(hist, allowed)) } : {}) });
  }
  // Tendance au-delà de l'horizon : sous les nouvelles règles, la courbe guide RTE fixe le rythme
  // des rouges ; on répartit les rouges attendus du mois sur ses jours éligibles.
  if (tunnel) {
    let cum = expRed;
    for (const m of MONTH_ORDER) {
      const inMonth = trend.filter((t) => +t.d.slice(5, 7) === m);
      const elig = inMonth.filter((t) => t.redOk);
      if (!elig.length) continue;
      const need = Math.max(0, Math.min(22, RED_GUIDE[m]) - cum);
      const pr = Math.min(0.85, need / elig.length);
      for (const t of elig) {
        const rest = 1 - pr;
        const base = (t.p.WHITE + t.p.BLUE) || 1;
        t.p = { RED: pr, WHITE: (t.p.WHITE / base) * rest, BLUE: (t.p.BLUE / base) * rest };
      }
      cum += pr * elig.length;
    }
  }
  const trendStart = addDays(today, horizon + 1);
  return { days, trend: { start: trendStart, values: trend.map((t) => [Math.round(t.p.WHITE * 100) / 100, Math.round(t.p.RED * 100) / 100]) } };
}
