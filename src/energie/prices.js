// Prix TTC utilisés par le tableau de bord. Grilles Tempo : src/tariffs.js.
import { tariffAt } from '../tariffs.js';

// Abonnements annuels TTC au 1er août 2026 (tarif Bleu EDF), par puissance souscrite.
// Sources : fournisseurs-electricite.com, Selectra (grilles EDF août 2026).
export const ABO = {
  TEMPO: { 6: 189.6, 9: 236.4, 12: 282.0, 15: 324.12, 18: 368.28, 24: 458.52, 30: 549.84, 36: 645.12 },
  BASE: { 3: 145.56, 6: 190.32, 9: 238.56, 12: 285.12, 15: 328.8, 18: 373.68, 24: 469.68, 30: 557.64, 36: 646.56 },
  HPHC: { 3: 145.56, 6: 190.32, 9: 238.56, 12: 285.12, 15: 328.8, 18: 373.68, 24: 469.68, 30: 557.64, 36: 646.56 },
};
// Prix du kWh TTC au 1er août 2026 (comparaison des options)
export const KWH = {
  BASE: (kva) => (kva <= 6 ? 0.2001 : 0.1985),
  HPHC: { HP: 0.2142, HC: 0.1589 },
};
export const PRICES_AS_OF = '2026-08-01';

export function aboYear(option, kva) {
  const grid = ABO[option] || ABO.TEMPO;
  const keys = Object.keys(grid).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= kva) ?? keys.at(-1);
  return grid[k];
}

/** Prix Tempo d'une couleur et d'une période à une date */
export function tempoPrice(date, color, period) {
  const t = tariffAt(date);
  return t[color || 'BLUE'][period];
}

/** Prix du gaz (€/kWh TTC, abonnement €/an) en vigueur à une date d'après les périodes saisies */
export function gasPriceAt(settings, date) {
  const ps = [...(settings.gas || [])].sort((a, b) => (a.from < b.from ? 1 : -1));
  return ps.find((p) => date >= p.from) || ps.at(-1) || { kwh: 0, abo: 0 };
}
