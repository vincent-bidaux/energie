import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideAt, simulate, cstd, thresholds, predictCons, MODEL } from '../src/model.js';

test('courbe guide des rouges', () => {
  assert.equal(guideAt('2026-10-15'), null);
  assert.equal(guideAt('2026-11-30'), 1);
  assert.equal(guideAt('2026-12-31'), 6);
  assert.equal(guideAt('2027-03-31'), 22);
  assert.ok(guideAt('2027-01-15') > 6 && guideAt('2027-01-15') < 16);
});

test('seuils RTE', () => {
  const t = thresholds('2026-09-01', 65, 22); // jour 1
  assert.ok(Math.abs(t.white - (4 - 0.015 - 0.026 * 65)) < 1e-9);
  assert.ok(Math.abs(t.red - (3.15 - 0.01 - 0.031 * 22)) < 1e-9);
});

test('la consommation monte quand il fait froid', () => {
  assert.ok(predictCons('2027-01-12', -2, -2, -2) > predictCons('2027-01-12', 10, 10, 10) + 8000);
  assert.ok(predictCons('2027-01-10', 5, 5, 5) < predictCons('2027-01-12', 5, 5, 5)); // dimanche < mardi
});

function fakeEnsemble(dates, temp, pcv = 0.1, members = 5) {
  const all = [];
  for (const d of dates) all.push(d);
  const mem = () => {
    const o = { temp: {}, rad: {}, pc: {} };
    for (const d of all) { o.temp[d] = temp; o.rad[d] = 600; o.pc[d] = Object.fromEntries(Object.keys(MODEL.wind.coef).map((k) => [k, pcv])); }
    return o;
  };
  return { days: all, members: Array.from({ length: members }, mem) };
}

test('simulation : froid sec → jours rouges/blancs, dimanche bleu, plafond de novembre', () => {
  const dates = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  const ens = fakeEnsemble(['2026-11-27', '2026-11-28', ...dates], -3);
  const r = simulate({ dates, ensDays: ens, state: MODEL.state, remaining: { WHITE: 37, RED: 21 }, sigma: 0 });
  const by = Object.fromEntries(r.map((x) => [x.date, x]));
  assert.equal(by['2026-11-29'].color, 'BLUE'); // dimanche
  assert.notEqual(by['2026-11-30'].color, 'BLUE');
  assert.ok(by['2026-12-01'].p.RED > 0.5);
  // 3 rouges déjà en novembre → le 30/11 ne peut pas être rouge
  const r2 = simulate({ dates, ensDays: ens, state: MODEL.state, remaining: { WHITE: 37, RED: 19 }, sigma: 0 });
  assert.equal(r2.find((x) => x.date === '2026-11-30').p.RED, 0);
});

test('simulation : temps doux → bleu', () => {
  const dates = ['2026-12-01', '2026-12-02'];
  const ens = fakeEnsemble(['2026-11-29', '2026-11-30', ...dates], 14, 0.6);
  const r = simulate({ dates, ensDays: ens, state: MODEL.state, remaining: { WHITE: 37, RED: 21 }, sigma: 0 });
  assert.ok(r.every((x) => x.color === 'BLUE'));
  assert.ok(cstd(40000, MODEL.state) < cstd(60000, MODEL.state));
});
