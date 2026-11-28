// Données fictives réalistes (aperçu du tableau de bord avant branchement des compteurs).
// Appartement, chauffage et eau chaude au gaz, ~3 000 kWh/an d'électricité, effacement les jours rouges.
import { addDays, diffDays, weekday, isHoliday } from '../rules.js';

function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const dayOfYear = (d) => diffDays(`${d.slice(0, 4)}-01-01`, d);

/** Température moyenne fictive mais plausible pour La Rochelle */
export function demoTemp(date) {
  const r = rng(hash(`t${date}`));
  const seasonal = 13.2 - 7.2 * Math.cos((2 * Math.PI * (dayOfYear(date) - 22)) / 365.25);
  // anomalie lissée : somme de sinusoïdes lentes + bruit
  const n = diffDays('2020-01-01', date);
  const anomaly = 2.2 * Math.sin(n / 5.3) + 1.4 * Math.sin(n / 11.7 + 1) + (r() - 0.5) * 2.2;
  return Math.round((seasonal + anomaly) * 10) / 10;
}

/** Courbe de 48 créneaux (Wh) pour une journée */
export function demoCurve(date, colorOf) {
  const r = rng(hash(`c${date}`));
  const wd = weekday(date), weekend = wd === 0 || wd === 6 || isHoliday(date);
  const color = colorOf(date) || 'BLUE';
  const m = +date.slice(5, 7);
  const winter = m >= 11 || m <= 2 ? 1 : m === 3 || m === 10 ? 0.5 : 0;
  const effort = color === 'RED' ? 0.58 : color === 'WHITE' ? 0.86 : 1;
  const slots = [];
  const sunset = 17 + 4 * (1 - winter) - (winter ? 0 : 0.5); // allumage des lumières
  const dish = r() < 0.45, wash = r() < (weekend ? 0.55 : 0.3), away = r() < 0.05;
  for (let i = 0; i < 48; i++) {
    const h = i / 2;
    let w = 140 + 30 * Math.sin(i * 1.7 + r() * 2) + r() * 30; // talon : frigo, box, veilles
    if (!away) {
      const hp = h >= 6 && h < 22;
      let act = 0;
      if (h >= 6.5 && h < 8.5 && !weekend) act += 380 + r() * 220; // matin
      if (h >= 8.5 && h < 11 && weekend) act += 420 + r() * 300;
      if (h >= 11.5 && h < 13.5) act += (weekend ? 700 : 200) * (0.6 + r() * 0.8); // repas
      if (h >= 13.5 && h < 18 && weekend) act += 260 + r() * 260;
      if (h >= 18.5 && h < 20.5) act += 720 + r() * 420; // cuisine du soir
      if (h >= sunset && h < 23) act += 140 + 120 * winter;
      if (h >= 20.5 && h < 23) act += 170 + r() * 150; // écrans
      if (hp) act *= effort;
      w += act;
      if (dish && h >= 22 && h < 23.5) w += 1150 * (0.8 + r() * 0.4); // lave-vaisselle en heures creuses
      if (wash && h >= 0 && h < 1.5) w += 900 * (0.8 + r() * 0.4); // lave-linge en heures creuses
      if (!dish && !wash && color === 'BLUE' && weekend && h >= 14 && h < 15.5) w += 800;
    }
    slots.push(Math.round(w / 2)); // W moyens sur 30 min → Wh
  }
  return slots;
}

/** Gaz : eau chaude + chauffage proportionnel aux degrés-jours, thermostat plus économe depuis l'hiver 2026 */
export function demoGas(date, tmean) {
  const r = rng(hash(`g${date}`));
  const m = +date.slice(5, 7);
  const heating = m >= 10 || m <= 4 || tmean < 12;
  const dju = Math.max(0, 17 - tmean);
  const k = date >= '2026-10-01' ? 2.75 : date >= '2024-10-01' ? 3.05 : 3.25;
  const ecs = 6.2 + (weekday(date) === 0 || weekday(date) === 6 ? 1.3 : 0);
  const kwh = ecs + (heating ? dju * k : 0) + (r() - 0.5) * 2.4;
  return Math.max(1.5, Math.round(kwh * 10) / 10);
}

/** Source de données fictive sur la plage [from, to] */
export function demoSource({ from, to, colorOf, weather }) {
  const elec = new Map(), gas = new Map(), wx = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const w = weather?.get(d);
    const t = w?.tmean ?? demoTemp(d);
    wx.set(d, w || { tmean: t, tmin: t - 3.5, tmax: t + 4 });
    const curve = demoCurve(d, colorOf);
    const r = rng(hash(`p${d}`));
    const peakSlot = curve.indexOf(Math.max(...curve));
    elec.set(d, { wh: curve.reduce((a, b) => a + b, 0), curve, pmax: Math.min(5600, Math.round((curve[peakSlot] * 2) * (1.2 + r() * 0.5) + 900 + r() * 1300)), pmax_at: `${String(Math.floor(peakSlot / 2)).padStart(2, '0')}:${peakSlot % 2 ? '4' : '1'}${Math.floor(r() * 9)}` });
    gas.set(d, { kwh: demoGas(d, t), m3: null, temp: null });
  }
  return { elec, gas, weather: wx };
}
