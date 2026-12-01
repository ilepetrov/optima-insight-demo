const test = require('node:test');
const assert = require('node:assert/strict');
const { createSimulation, minuteAt, sites, ratedMwp, nominalAc, turnSeconds, stopWind, reserve } = require('../cabina-simulazione.js');

const get = (state, id) => state.cases.find(ticket => ticket.id === id);
const position = state => state.fleet.map(({ id, x, y }) => [id, x, y]);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≈ ${expected}`);

test('un solo parco da 5 MWp e un turno con RoboClean già in movimento', () => {
  assert.equal(sites.length, 5);
  assert.equal(sites.flatMap(site => site.rows).length, 100);
  assert.equal(new Set(sites.flatMap(site => site.rows.map(row => row.id))).size, 100);
  assert.equal(ratedMwp, 5);
  assert.equal(nominalAc, 4.5);
  assert.equal(turnSeconds, 260);
  const simulation = createSimulation();
  const opened = simulation.advanceTo(minuteAt(0));
  const later = simulation.advanceTo(minuteAt(2));
  assert.equal(get(opened, 'RESA-01').status, 'In verifica');
  assert.equal(opened.fleet[0].missionId, 'IS-01');
  assert.notDeepEqual(position(later), position(opened));
  assert.ok(later.energy > opened.energy);
});

test('il triage distingue meteo, inverter, limite di rete e perdita di segnale', () => {
  const simulation = createSimulation();
  const initial = simulation.advanceTo(951);
  const cloudy = simulation.advanceTo(959);
  assert.ok(cloudy.power.expected < initial.power.expected * .7);
  assert.ok(cloudy.power.exported < initial.power.exported * .7);
  assert.ok(cloudy.events.some(event => event.title === 'Calo coerente con le nuvole'));
  assert.equal(get(cloudy, 'OM-01'), undefined);

  const fault = simulation.advanceTo(967);
  assert.equal(fault.power.signals[3].alarm, true);
  assert.equal(get(fault, 'OM-01').owner, 'Tecnico O&M');
  assert.equal(get(fault, 'OM-01').status, 'Assegnato');
  assert.equal(get(simulation.advanceTo(990), 'OM-01').status, 'Ripristinato');
  assert.equal(get(simulation.advanceTo(993), 'OM-01').status, 'Chiuso');

  const limited = simulation.advanceTo(1005);
  assert.equal(limited.power.restricted, true);
  near(limited.power.exported, 1.65);
  assert.ok(limited.power.curtailedMw > 0);
  assert.equal(limited.cases.length, 2);
  const gap = simulation.advanceTo(1024);
  assert.equal(gap.power.restricted, false);
  assert.equal(gap.power.signals[1].ac, null);
  assert.ok(gap.power.exported > 0);
  assert.equal(get(gap, 'DATI-01').status, 'Verifica fonte');
  assert.equal(get(simulation.advanceTo(1028), 'DATI-01').status, 'Chiuso');
  const night = simulation.advanceTo(1199);
  assert.equal(night.power.exported, 0);
  assert.equal(night.power.signals[1].ac, 0);
});

test('il ticket lega ispezione, pulizia, pausa meteo, rapporti ed esito sui filari di controllo', () => {
  const simulation = createSimulation();
  const plan = simulation.advanceTo(963);
  assert.equal(get(plan, 'RESA-01').status, 'Pianificato');
  assert.equal(plan.evidence.reported, 4);
  assert.equal(plan.evidence.beforeMinutes, 30);
  assert.ok(plan.evidence.forecastNet > 0);
  assert.deepEqual(plan.reports.map(report => report.missionId), ['IS-01', 'IS-01']);
  const paused = simulation.advanceTo(1209);
  const cleanedAtPause = [...paused.cleaned];
  const gust = simulation.advanceTo(1221);
  assert.ok(gust.weather.gust >= stopWind);
  assert.equal(get(gust, 'RESA-01').status, 'Sospeso per vento');
  assert.deepEqual(position(gust), position(paused));
  assert.deepEqual([...gust.cleaned], cleanedAtPause);
  assert.equal(get(simulation.advanceTo(1224), 'RESA-01').status, 'Sospeso per vento');
  assert.equal(get(simulation.advanceTo(1226), 'RESA-01').status, 'In esecuzione');

  const clean = simulation.advanceTo(1270);
  assert.equal(clean.cleaned.size, 16);
  assert.equal(sites.find(site => site.id === 'C').rows.filter(row => row.control && !clean.cleaned.has(row.id)).length, 4);
  assert.equal(get(clean, 'RESA-01').status, 'Da verificare');
  assert.equal(clean.evidence.verifiedMinutes, 0);
  assert.equal(clean.reports.length, 4);
  for (const report of clean.reports) {
    assert.equal(report.ticketId, 'RESA-01');
    assert.ok(report.battery >= reserve);
    assert.ok(report.missionKwh > 0);
    assert.ok(Object.isFrozen(report));
    assert.ok(clean.events.some(event => event.missionId === report.missionId && event.actor === report.unitId));
  }
  const beforeClosure = simulation.advanceTo(1940);
  assert.equal(beforeClosure.evidence.confirmed, false);
  assert.equal(get(beforeClosure, 'RESA-01').status, 'Da verificare');
  const complete = simulation.advanceTo(minuteAt(turnSeconds));
  assert.equal(get(complete, 'RESA-01').status, 'Chiuso');
  assert.equal(complete.evidence.confirmed, true);
  assert.equal(complete.evidence.verifiedMinutes, 30);
  near(complete.evidence.after.control, complete.evidence.before.control);
  near(complete.evidence.gain, .078);
  assert.ok(complete.evidence.recoveredKwh > 11 && complete.evidence.recoveredKwh < 13);
  assert.equal(complete.events.at(-1).title, 'Consegna del turno');
  for (const [i, event] of complete.events.entries()) {
    assert.equal(event.id, i + 1);
    assert.ok(Object.isFrozen(event));
    if (i) assert.ok(event.minute >= complete.events[i - 1].minute);
  }
  assert.equal(createSimulation().advanceTo(minuteAt(0)).cleaned.size, 0);
});
