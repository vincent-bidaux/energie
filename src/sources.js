// Récupération des données externes. Chaque fonction renvoie des données normalisées
// ou lève une erreur ; l'orchestration (repli, stockage) est dans ingest.js.

const UA = 'energie.abpq.cc/tempo (+https://energie.abpq.cc/tempo/)';

async function getJSON(url, timeout = 10000) {
  const r = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': UA },
    signal: AbortSignal.timeout(timeout),
    cf: { cacheTtl: 0 },
  });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

const RTE_COLOR = { BLUE: 'BLUE', WHITE: 'WHITE', RED: 'RED' };
const FR_COLOR = { bleu: 'BLUE', blanc: 'WHITE', rouge: 'RED', BLEU: 'BLUE', BLANC: 'WHITE', ROUGE: 'RED' };
const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function parseRteValues(values) {
  const out = [];
  for (const [k, v] of Object.entries(values || {})) {
    if (!isISO(k) || !RTE_COLOR[v]) continue;
    out.push({ date: k, color: RTE_COLOR[v], fallback: values[`${k}-fallback`] === 'true' });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** RTE — couleurs d'aujourd'hui et demain (endpoint public du Portail Services RTE) */
export async function rteLight() {
  const j = await getJSON('https://www.services-rte.com/cms/open_data/v1/tempoLight');
  return parseRteValues(j.values);
}

/** RTE — toutes les couleurs d'une saison (ex. "2024-2025"), depuis 2014-2015 */
export async function rteSeason(season) {
  const j = await getJSON(`https://www.services-rte.com/cms/open_data/v1/tempo?season=${season}`, 15000);
  return parseRteValues(j.values);
}

/** RTE — signaux PP (jours de période de pointe du mécanisme de capacité) */
export async function rtePP() {
  const j = await getJSON('https://www.services-rte.com/api/public/signalsPp');
  return (j.signals || [])
    .map((s) => ({ date: String(s.date).slice(0, 10), isPp: !!s.isPp }))
    .filter((s) => isISO(s.date));
}

/** Repli : Jour Tempo (redistribue l'API RTE Tempo Like Supply Contract) */
export async function jourTempo() {
  const j = await getJSON('https://jourtempo.fr/api/v1/tempo.json');
  return [j.aujourdhui, j.demain]
    .filter((d) => d && isISO(d.date) && FR_COLOR[d.code])
    .map((d) => ({ date: d.date, color: FR_COLOR[d.code], fallback: false }));
}

/** Prévisions : Calendrier Tempo EDF (CC BY 4.0) — probabilités jusqu'à J+15 */
export async function calendrierTempo() {
  const j = await getJSON('https://www.calendrier-tempo.fr/api/predictions');
  return (j.predictions || [])
    .filter((p) => isISO(p.date) && !p.confirmed)
    .map((p) => ({
      date: p.date,
      color: FR_COLOR[p.couleur_predite] || null,
      p: normalize({ BLUE: +p.probabilite_bleu || 0, WHITE: +p.probabilite_blanc || 0, RED: +p.probabilite_rouge || 0 }),
      note: typeof p.raison === 'string' ? p.raison.slice(0, 160) : null,
      temp: Number.isFinite(p.temp_moy_prevue) ? p.temp_moy_prevue : null,
    }));
}

/** Prévisions : Open DPE — une couleur + une probabilité par jour */
export async function openDpe() {
  const j = await getJSON('https://open-dpe.fr/assets/tempo_days_lite.json');
  return (Array.isArray(j) ? j : [])
    .filter((d) => isISO(d.date) && FR_COLOR[d.couleur])
    .map((d) => {
      const c = FR_COLOR[d.couleur];
      const pr = Math.min(1, Math.max(0, +d.probability || 0));
      const others = ['BLUE', 'WHITE', 'RED'].filter((x) => x !== c);
      const p = { [c]: pr, [others[0]]: (1 - pr) / 2, [others[1]]: (1 - pr) / 2 };
      return { date: d.date, color: c, p, note: null, temp: null };
    });
}

export function normalize(p) {
  const s = (p.BLUE || 0) + (p.WHITE || 0) + (p.RED || 0);
  if (!s) return { BLUE: 1 / 3, WHITE: 1 / 3, RED: 1 / 3 };
  return { BLUE: (p.BLUE || 0) / s, WHITE: (p.WHITE || 0) / s, RED: (p.RED || 0) / s };
}

// Poids dans le consensus selon l'horizon h (jours). Notre modèle domine à court terme (backtest : docs/MODELE.md).
export const FORECAST_SOURCES = {
  'tempo-maison': { name: 'Tempo maison (notre modèle)', url: 'https://github.com/vincent-bidaux/energie/blob/main/docs/MODELE.md', license: 'MIT', own: true, weight: (h) => (h <= 3 ? 0.6 : h <= 7 ? 0.45 : 0.3), weightLabel: '0,6 → 0,3' },
  'calendrier-tempo': { name: 'Calendrier Tempo EDF', url: 'https://www.calendrier-tempo.fr', license: 'CC BY 4.0', fetch: calendrierTempo, weight: (h) => (h <= 3 ? 0.3 : 0.4), weightLabel: '0,3 → 0,4' },
  'open-dpe': { name: 'Open DPE', url: 'https://open-dpe.fr/tempo-forecast/', license: 'CC BY 4.0', fetch: openDpe, weight: (h) => (h <= 3 ? 0.1 : 0.15), weightLabel: '0,1 → 0,15' },
};
