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
];

export function tariffAt(iso) {
  return TARIFFS.find((t) => iso >= t.from) || TARIFFS[TARIFFS.length - 1];
}
