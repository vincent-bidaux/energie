import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedColors, isHoliday, seasonOf, seasonLength, activeTempoDate, tempoPeriod, countsFromString } from '../src/rules.js';
import { buildForecast } from '../src/forecast.js';

test('saisons', () => {
  assert.equal(seasonOf('2026-09-01'), '2026-2027');
  assert.equal(seasonOf('2026-08-31'), '2025-2026');
  assert.equal(seasonLength('2027-2028'), 366);
  assert.equal(countsFromString('', '2027-2028').quota.BLUE, 301);
});

test('jours fériés', () => {
  assert.ok(isHoliday('2027-03-29')); // lundi de Pâques 2027
  assert.ok(isHoliday('2026-11-11'));
  assert.ok(!isHoliday('2026-11-30'));
});

test('couleurs possibles', () => {
  assert.deepEqual(allowedColors('2026-11-29'), ['BLUE']); // dimanche
  assert.deepEqual(allowedColors('2026-11-28'), ['BLUE', 'WHITE']); // samedi
  assert.deepEqual(allowedColors('2026-11-30'), ['BLUE', 'WHITE', 'RED']);
  assert.deepEqual(allowedColors('2026-12-24'), ['BLUE', 'WHITE']); // exclu depuis la réforme
  assert.deepEqual(allowedColors('2026-12-31'), ['BLUE', 'WHITE']);
  assert.deepEqual(allowedColors('2025-12-24'), ['BLUE', 'WHITE', 'RED']); // avant la réforme
  assert.deepEqual(allowedColors('2027-04-01'), ['BLUE', 'WHITE']); // hors fenêtre rouge
  assert.deepEqual(allowedColors('2027-03-29'), ['BLUE', 'WHITE']); // férié
});

test('journée Tempo et heures creuses', () => {
  assert.equal(activeTempoDate({ date: '2026-11-28', hour: 5 }), '2026-11-27');
  assert.equal(activeTempoDate({ date: '2026-11-28', hour: 6 }), '2026-11-28');
  assert.equal(tempoPeriod(21), 'HP');
  assert.equal(tempoPeriod(22), 'HC');
  assert.equal(tempoPeriod(5), 'HC');
});

test('prévision : PP → rouge, plafond du tunnel, dimanche bleu', () => {
  const base = { today: '2026-11-27', official: { '2026-11-28': 'WHITE' }, weights: {}, stats: null, horizon: 5 };
  const r = buildForecast({ ...base, pp: { '2026-11-30': true }, sources: {}, remaining: { BLUE: 218, WHITE: 37, RED: 21 } });
  assert.equal(r.days.find((d) => d.date === '2026-11-29').color, 'BLUE');
  assert.equal(r.days.find((d) => d.date === '2026-11-30').color, 'RED');
  // 3 rouges déjà en novembre → plafond de novembre atteint
  const src = { s: { '2026-11-30': { color: 'RED', p: { BLUE: 0, WHITE: 0.1, RED: 0.9 } } } };
  const r2 = buildForecast({ ...base, pp: {}, sources: src, remaining: { BLUE: 218, WHITE: 37, RED: 19 } });
  assert.notEqual(r2.days.find((d) => d.date === '2026-11-30').color, 'RED');
});
