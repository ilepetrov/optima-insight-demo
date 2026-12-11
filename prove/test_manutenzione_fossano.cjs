const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { sunAt, trackerAngle, TRACKER } = require('../netlify/lib/fossano-tracker.js');

const year = buildYear(meteo);
const plain = buildYear(meteo, 365, { maintenanceEvents: false });
const { maintenance } = year;
const rome = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const quarters = run => run.days.flatMap(day => day.samples.map((sample, i) => ({ at: day.start + i * run.quarter, sample })));
const yearQuarters = quarters(year);
const plainQuarters = quarters(plain);
const stuck = maintenance.stuck[0];
const hail = maintenance.hail[0];
const during = (at, from, to) => at >= from && at < to;

test('la fila F031 si ferma il 22 agosto alle 09:00 e TRK-001 resta aperto fino al 24', () => {
  assert.deepEqual(maintenance.rows.length, 100);
  assert.deepEqual(maintenance.rows.find(row => row.id === 'F031'), { id: 'F031', sector: 1 });
  assert.equal(maintenance.tracker, TRACKER);
  assert.equal(year.weather.events, 'Fila ferma e grandine simulate: eventi inventati per la prova, non misurati');
  assert.equal(stuck.id, 'TRK-001');
  assert.equal(stuck.row, 'F031');
  assert.equal(stuck.sector, 1);
  assert.equal(rome.format(stuck.from), '2023-08-22 09:00');
  assert.equal(rome.format(stuck.to), '2023-08-24 11:00');
  const sun = sunAt(stuck.from);
  assert.equal(stuck.angle, Math.round(trackerAngle(sun.elevation, sun.azimuth, TRACKER) * 10) / 10);

  const ticket = maintenance.tickets.find(item => item.id === 'TRK-001');
  assert.equal(ticket.kind, 'inclinazione');
  assert.equal(ticket.point, 'Fila F031');
  assert.equal(ticket.sector, 1);
  assert.equal(ticket.mission, null);
  assert.equal(rome.format(ticket.at).slice(0, 10), '2023-08-22');
  assert.equal(rome.format(ticket.closedAt).slice(0, 10), '2023-08-24');
  assert.ok(ticket.at > stuck.from && ticket.closedAt >= stuck.to);
  const opened = sunAt(ticket.at);
  const expected = trackerAngle(opened.elevation, opened.azimuth, TRACKER);
  assert.ok(opened.elevation >= TRACKER.minElevation);
  assert.ok(Math.abs(stuck.angle - expected) > TRACKER.tolerance);
  // il quarto d'ora prima dell'apertura era ancora dentro la tolleranza (o senza misura)
  const before = sunAt(ticket.at - year.quarter);
  assert.ok(before.elevation < TRACKER.minElevation
    || Math.abs(stuck.angle - trackerAngle(before.elevation, before.azimuth, TRACKER)) <= TRACKER.tolerance);
  assert.deepEqual(ticket.reading, { reason: 'scostamento_angolare', at: ticket.at, value: stuck.angle, reference: expected,
    threshold: TRACKER.tolerance, evidence: null, image: null });
});

test('con la fila ferma e il sole alto perde il settore B, nella voce degli inseguitori e non in quella dello sporco', () => {
  const high = yearQuarters.map((row, i) => ({ ...row, plain: plainQuarters[i].sample }))
    .filter(({ at }) => during(at, stuck.from, stuck.to) && sunAt(at).elevation >= 30);
  assert.ok(high.length >= 60, 'servono i quarti d’ora di sole alto dei tre giorni');
  for (const { at, sample, plain: before } of high) {
    assert.ok(sample.losses[4] > 0, rome.format(at));
    assert.ok(sample.inverters[1] < before.inverters[1], rome.format(at));
    assert.equal(sample.losses[0], before.losses[0], rome.format(at));
    assert.deepEqual(sample.inverters.filter((_, i) => i !== 1), before.inverters.filter((_, i) => i !== 1));
  }
});

test('la grandine cade il giorno di agosto più piovoso, con le file in protezione dall’avviso', () => {
  const august = meteo.precipitation.map((mm, i) => [rome.format(year.start + i * 86400000 + 12 * 3600000).slice(0, 10), mm])
    .filter(([date]) => date.slice(5, 7) === '08');
  const wettest = august.reduce((best, day) => day[1] > best[1] ? day : best);
  assert.deepEqual(wettest, ['2023-08-28', 39.47]);
  assert.equal(maintenance.hail.length, 1);
  assert.equal(hail.id, 'GRA-001');
  assert.deepEqual([hail.warnedAt, hail.stowFrom, hail.stowTo, hail.hailFrom, hail.hailTo].map(at => rome.format(at)),
    ['2023-08-28 15:30', '2023-08-28 15:30', '2023-08-28 17:45', '2023-08-28 16:00', '2023-08-28 17:30']);
  assert.ok(!maintenance.tickets.some(ticket => ticket.id.startsWith('GRA')));

  const stow = yearQuarters.filter(({ at }) => during(at, hail.stowFrom, hail.stowTo));
  assert.equal(stow.length, 9);
  assert.ok(stow.every(({ sample }) => sample.losses[4] >= 0));
  // verso le 17:30 il sole è a ovest e l'angolo atteso arriva a 60°, lo stesso della protezione: lì non si perde niente.
  // Si perde in ogni quarto d'ora in cui la protezione sposta le file dall'atteso più della tolleranza.
  const away = stow.filter(({ at }) => {
    const sun = sunAt(at);
    return Math.abs(TRACKER.stow - trackerAngle(sun.elevation, sun.azimuth, TRACKER)) > TRACKER.tolerance;
  });
  assert.ok(away.length >= 6, 'la protezione deve spostare le file per buona parte della grandine');
  for (const { at, sample } of away) assert.ok(sample.losses[4] > 0, rome.format(at));
  const outside = yearQuarters.filter(({ at }) => !during(at, stuck.from, stuck.to) && !during(at, hail.stowFrom, hail.stowTo));
  assert.equal(outside.length + stow.length + yearQuarters.filter(({ at }) => during(at, stuck.from, stuck.to)).length, 35040);
  assert.ok(outside.every(({ sample }) => sample.losses[4] === 0));
  assert.equal(year.totals.losses.length, 5);
  assert.ok(year.totals.losses[4] > 0);
});

test('l’erba cresce in estate, si taglia la notte stessa e il ticket si chiude la mattina dopo', () => {
  const { zones, mornings, mowings } = maintenance.grass;
  assert.equal(year.weather.grass, 'Crescita dell’erba simulata, non misurata');
  assert.deepEqual(zones.map(zone => zone.label), ['Settore A · sotto i pannelli', 'Settore B · sotto i pannelli',
    'Settore C · sotto i pannelli', 'Settore D · sotto i pannelli', 'Settore E · sotto i pannelli', 'Perimetro']);
  assert.deepEqual(zones.map(zone => zone.sector), [0, 1, 2, 3, 4, null]);
  assert.deepEqual(mornings.map(row => row.date), year.days.map(day => day.date));
  assert.ok(mornings.every(row => row.heights.length === 6));
  assert.ok(mornings.filter(row => row.date < '2023-03-01').every(row => row.heights.every(height => height === 8)));

  const sfa = maintenance.tickets.filter(ticket => ticket.kind === 'sfalcio');
  assert.deepEqual(sfa.map(ticket => ticket.id), sfa.map((_, i) => 'SFA-' + String(i + 1).padStart(3, '0')));
  assert.deepEqual(sfa.map(ticket => ticket.id), mowings.map(mowing => mowing.id));
  const month = ticket => rome.format(ticket.at).slice(5, 7);
  assert.ok(sfa.some(ticket => ['07', '08'].includes(month(ticket))));
  assert.ok(!sfa.some(ticket => ['12', '01', '02'].includes(month(ticket))));
  for (const [i, ticket] of sfa.entries()) {
    const mowing = mowings[i];
    const zone = zones.find(item => item.id === mowing.zone);
    const date = rome.format(ticket.at).slice(0, 10);
    assert.equal(rome.format(ticket.at).slice(11), '08:00');
    assert.equal(rome.format(mowing.mownAt), date + ' 23:00');
    assert.equal(rome.format(ticket.closedAt).slice(11), '08:00');
    assert.equal(ticket.closedAt, mowing.closedAt);
    assert.ok(ticket.reading.value > 25 && ticket.reading.value === mowing.height);
    assert.deepEqual([ticket.point, ticket.zone, ticket.sector], [zone.label, zone.zone, zone.sector]);
    assert.deepEqual(ticket.reading, { reason: 'altezza_vegetazione', at: ticket.at, value: mowing.height, reference: null,
      threshold: 25, evidence: 'SIM-CAM-' + zone.id + '-' + date, image: 'erba-alta.svg' });
    const zoneIndex = zones.indexOf(zone);
    const next = mornings.find(row => row.date === rome.format(ticket.closedAt).slice(0, 10));
    assert.ok(next.heights[zoneIndex] > 6 && next.heights[zoneIndex] <= 6 + 1.2);
  }
});

test('ogni ticket si chiude dopo l’apertura e i nomi non si ripetono', () => {
  assert.ok(maintenance.tickets.length > 1);
  assert.ok(maintenance.tickets.every(ticket => ticket.closedAt === null || ticket.closedAt > ticket.at));
  const ids = [...year.jobs, ...year.faults, ...maintenance.tickets].map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
});

// Impronta dell'anno nel formato del motore prima del compito 6 (commit 2ba7f52): tutto tranne version,
// maintenance e weather.grass, con losses alle prime 4 voci. Calcolata con quel motore e scritta qui a mano.
const fingerprint = run => createHash('sha256').update(JSON.stringify(
  { ...run, version: undefined, maintenance: undefined, weather: { solar: run.weather.solar, rain: run.weather.rain } },
  (key, value) => key === 'losses' ? value.slice(0, 4) : value)).digest('hex');

test('senza eventi l’anno è quello di prima, e la quinta voce resta a zero', () => {
  assert.equal(year.version, 'fossano-anno-2023-tracker-v1');
  assert.equal(plain.version, 'fossano-anno-2023-tracker-v1');
  assert.deepEqual([plain.maintenance.stuck, plain.maintenance.hail], [[], []]);
  assert.ok(plainQuarters.every(({ sample }) => sample.losses.length === 5 && sample.losses[4] === 0));
  assert.equal(fingerprint(plain), 'f0ea51d2cfe226dd9d5f2ce0c219c5f0418efd9ea14f42e4918c1691e3db6aa5');
  assert.deepEqual(year.faults, plain.faults);
  assert.deepEqual(year.jobs.map(({ verificationWh, ...job }) => job), plain.jobs.map(({ verificationWh, ...job }) => job));
});
