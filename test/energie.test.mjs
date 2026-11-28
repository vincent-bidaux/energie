import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCurve, parseDaily, parsePmax, prmFromToken, localTime } from '../src/energie/linky.js';
import { dayEnergy, slotInfo } from '../src/energie/dashboard.js';
import { fromPygazpar } from '../src/energie/ingest.js';
import { sanitize } from '../src/energie/settings.js';

const v5 = (unit, points, pas) => ({ pas, grandeur: [{ unite: unit, points }] });

test('journalier v5 et ancien format', () => {
  assert.deepEqual(parseDaily(v5('Wh', [{ d: '2026-11-01', v: '12873' }, { d: '2026-11-02', v: null }])), [{ date: '2026-11-01', wh: 12873 }]);
  assert.deepEqual(parseDaily({ reading_type: { unit: 'kWh' }, interval_reading: [{ date: '2026-11-01', value: '12.5' }] }), [{ date: '2026-11-01', wh: 12500 }]);
});

test('courbe : horodatage en fin d’intervalle (format historique)', () => {
  const pts = [];
  for (let i = 1; i <= 48; i++) {
    const m = i * 30;
    const d = m === 1440 ? '2026-11-02 00:00:00' : `2026-11-01 ${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}:00`;
    pts.push({ value: String(1000 + i), date: d });
  }
  const days = parseCurve({ reading_type: { unit: 'W' }, interval_reading: pts }, '2026-11-01');
  assert.equal(Object.keys(days).length, 1);
  assert.equal(days['2026-11-01'].length, 48);
  assert.equal(days['2026-11-01'][0], Math.round(1001 / 2)); // 00:00–00:30
  assert.equal(days['2026-11-01'][47], Math.round(1048 / 2));
});

test('courbe : horodatage ISO en début d’intervalle, pas de 15 min', () => {
  const pts = [];
  for (let k = 0; k < 96; k++) {
    const h = Math.floor(k / 4), mi = (k % 4) * 15;
    pts.push({ d: `2026-07-01T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00+02:00`, v: 400 });
  }
  const days = parseCurve(v5('W', pts, 'PT15M'), '2026-07-01');
  assert.equal(days['2026-07-01'].length, 48);
  assert.ok(days['2026-07-01'].every((x) => x === 200)); // 2 × 400 W × 0,25 h
});

test('heure locale de Paris depuis un horodatage UTC', () => {
  assert.deepEqual(localTime('2026-11-01T23:30:00Z'), { date: '2026-11-02', hour: 0, minute: 30 });
  assert.deepEqual(localTime('2026-11-01 00:30:00', -30), { date: '2026-11-01', hour: 0, minute: 0 });
});

test('puissance max', () => {
  assert.deepEqual(parsePmax(v5('VA', [{ d: '2026-11-01 19:27:46', v: '4410' }])), [{ date: '2026-11-01', va: 4410, at: '19:27' }]);
});

test('PRM depuis le jeton', () => {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(prmFromToken(`${b({ alg: 'x' })}.${b({ sub: ['12345678901234'] })}.s`), '12345678901234');
  assert.equal(prmFromToken('nope'), null);
});

test('créneaux Tempo : 0–6 h appartient à la journée Tempo de la veille', () => {
  assert.deepEqual(slotInfo('2026-11-27', 0), { tempoDay: '2026-11-26', period: 'HC' });
  assert.deepEqual(slotInfo('2026-11-27', 12), { tempoDay: '2026-11-27', period: 'HP' });
  assert.deepEqual(slotInfo('2026-11-27', 44), { tempoDay: '2026-11-27', period: 'HC' });
});

test('coût d’une journée avec courbe (rouge la veille, bleu le jour)', () => {
  const colorOf = (d) => (d === '2026-11-26' ? 'RED' : 'BLUE');
  const curve = new Array(48).fill(500); // 0,5 kWh par créneau → 24 kWh
  const en = dayEnergy('2026-11-27', { curve, wh: null }, colorOf, 0.3);
  assert.equal(en.total, 24000);
  assert.equal(en.hp, 16000);
  assert.equal(en.hcEarly, 6000);
  const exp = 6 * 0.1615 + 16 * 0.1654 + 2 * 0.1356;
  assert.ok(Math.abs(en.cost - exp) < 1e-9);
  assert.equal(en.est, 0);
});

test('lignes pygazpar', () => {
  const r = fromPygazpar([{ time_period: '01/11/2026', start_date: '2026-11-01', energy_kwh: 33.4, volume_m3: 3, 'converter_factor_kwh/m3': 11.13, temperature_degC: 7.1, type: 'Mesuré' }]);
  assert.deepEqual(r, [{ date: '2026-11-01', kwh: 33.4, m3: 3, conv: 11.13, temp: 7.1, kind: 'Mesuré' }]);
});

test('réglages assainis', () => {
  const s = sanitize({ kva: 7, gas: [{ from: 'x' }], djuBase: 50 });
  assert.equal(s.kva, 6);
  assert.equal(s.gas.length, 1);
  assert.equal(s.djuBase, 22);
});
