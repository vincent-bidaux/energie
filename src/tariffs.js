// Prix du kWh TTC de l'option Tempo (tarif réglementé EDF), identiques quelle que soit la puissance.
// Source : grille au 1er août 2026 (arrêtés publiés au JO du 29 juillet 2026),
// relayée par EDF, Selectra, Effy, Moneyvox — voir docs/TEMPO.md.
export const TARIFFS = [
  {
    from: '2026-08-01',
    BLUE: { HC: 0.1356, HP: 0.1654 },
    WHITE: { HC: 0.1536, HP: 0.1921 },
    RED: { HC: 0.1615, HP: 0.7295 },
  },
  {
    from: '2026-02-01',
    BLUE: { HC: 0.1325, HP: 0.1612 },
    WHITE: { HC: 0.1499, HP: 0.1871 },
    RED: { HC: 0.1575, HP: 0.706 },
  },
  // Grilles antérieures : utilisées par le tableau de bord énergie pour chiffrer l'historique.
  // Sources : Hello Watt, Les Furets, Picbleu, observatoires.net (historiques des grilles Tempo TTC).
  { from: '2025-08-01', BLUE: { HC: 0.1232, HP: 0.1494 }, WHITE: { HC: 0.1391, HP: 0.173 }, RED: { HC: 0.146, HP: 0.6468 } },
  { from: '2025-02-01', BLUE: { HC: 0.1288, HP: 0.1552 }, WHITE: { HC: 0.1447, HP: 0.1792 }, RED: { HC: 0.1518, HP: 0.6586 } },
  { from: '2024-02-01', BLUE: { HC: 0.1296, HP: 0.1609 }, WHITE: { HC: 0.1486, HP: 0.1894 }, RED: { HC: 0.1568, HP: 0.7562 } },
  { from: '2023-08-01', BLUE: { HC: 0.1056, HP: 0.1369 }, WHITE: { HC: 0.1246, HP: 0.1654 }, RED: { HC: 0.1328, HP: 0.7324 } },
  { from: '2023-02-01', BLUE: { HC: 0.097, HP: 0.1249 }, WHITE: { HC: 0.114, HP: 0.1508 }, RED: { HC: 0.1216, HP: 0.6712 } },
];

export function tariffAt(iso) {
  return TARIFFS.find((t) => iso >= t.from) || TARIFFS[TARIFFS.length - 1];
}
