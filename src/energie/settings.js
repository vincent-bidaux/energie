// Réglages du tableau de bord (stockés dans meta 'e:settings')
import { getMeta, setMeta } from '../ingest.js';

export const DEFAULT_SETTINGS = {
  kva: 6,
  // Périodes de prix du gaz. Valeur par défaut : prix repère CRE chauffage (B1), zone 1, novembre 2026.
  // À remplacer par le prix du contrat EDF (Réglages du tableau de bord).
  gas: [{ from: '2000-01-01', kwh: 0.1576, abo: 360.79, label: 'Prix repère CRE nov. 2026' }],
  location: { name: 'La Rochelle', lat: 46.16, lon: -1.15 },
  djuBase: 17,
  heatingFrom: 10, // saison de chauffe : octobre → avril
};

const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function sanitize(input = {}) {
  const s = { ...DEFAULT_SETTINGS };
  if (input.kva != null) s.kva = [3, 6, 9, 12, 15, 18, 24, 30, 36].includes(+input.kva) ? +input.kva : DEFAULT_SETTINGS.kva;
  if (Array.isArray(input.gas) && input.gas.length) {
    s.gas = input.gas.slice(0, 40).filter((p) => p && ISO.test(p.from)).map((p) => ({
      from: p.from,
      kwh: clampNum(p.kwh, 0, 2, 0.15),
      abo: clampNum(p.abo, 0, 2000, 0),
      label: String(p.label || '').slice(0, 60),
    }));
    if (!s.gas.length) s.gas = DEFAULT_SETTINGS.gas;
  }
  if (input.location && Number.isFinite(+input.location.lat) && Number.isFinite(+input.location.lon)) {
    s.location = {
      name: String(input.location.name || '').slice(0, 60) || 'Lieu',
      lat: clampNum(input.location.lat, -90, 90, 46.16),
      lon: clampNum(input.location.lon, -180, 180, -1.15),
    };
  }
  if (input.djuBase != null) s.djuBase = clampNum(input.djuBase, 10, 22, 17);
  return s;
}

export async function getSettings(env) {
  const raw = await getMeta(env, 'e:settings');
  return sanitize(raw ? JSON.parse(raw) : {});
}
export async function saveSettings(env, input) {
  const s = sanitize(input);
  await setMeta(env, 'e:settings', s);
  return s;
}
