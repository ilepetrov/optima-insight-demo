const test = require('node:test');
const assert = require('node:assert/strict');
const { sunAt, trackerAngle, cosIncidence, TRACKER } = require('../netlify/lib/fossano-tracker.js');

const casi = [ // [elevazione, azimut, gcr, angolo atteso]
  [30, 120, .40, -56.31], [60, 180, .40, 0], [10, 250, .40, 16.83], [5, 100, .40, -7.70],
  [45, 220, .40, 32.73], [20, 90, .40, -38.77], [15, 95, .20, -60], [2, 270, .40, 3.01],
];
test('l’angolo atteso è quello della funzione del database', () => {
  for (const [e, a, gcr, atteso] of casi)
    assert.equal(trackerAngle(e, a, { axisAzimuth: 180, axisTilt: 0, slope: 0, gcr, min: -60, max: 60 }), atteso);
});
test('il sole di Fossano è dove deve essere', () => {
  const massimo = giorno => Math.max(...Array.from({ length: 96 }, (_, q) => sunAt(Date.parse(giorno) + q * 900000).elevation));
  assert.ok(Math.abs(massimo('2023-06-21T00:00:00Z') - 68.9) < .5);
  assert.ok(Math.abs(massimo('2023-12-21T00:00:00Z') - 22.0) < .5);
});
test('a mezzogiorno solare una fila piatta riceve il sole in pieno', () => {
  const sole = sunAt(Date.parse('2023-06-21T11:30:00Z'));
  assert.ok(Math.abs(sole.azimuth - 180) < 3);
  assert.ok(Math.abs(cosIncidence(sole, 0) - Math.sin(sole.elevation * Math.PI / 180)) < 1e-9);
});
test('un dato mancante dà null, mai 0', () => {
  assert.equal(trackerAngle(null, 120, TRACKER), null);
  assert.equal(trackerAngle(30, undefined, TRACKER), null);
});
test('la mattina il sole è a est e la fila ruota verso est (negativo)', () => {
  const mattina = sunAt(Date.parse('2023-06-21T06:00:00Z'));
  assert.ok(mattina.azimuth < 180);
  assert.ok(trackerAngle(mattina.elevation, mattina.azimuth, TRACKER) < 0);
});
