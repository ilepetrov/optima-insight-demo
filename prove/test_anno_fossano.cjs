const test = require('node:test');
const assert = require('node:assert/strict');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear, add, empty } = require('./motore_anno_fossano.cjs');
const { calendar, period, speed } = require('../netlify/lib/anno-fossano.cjs');
const { quarterAt } = require('../netlify/lib/tempo-fossano.js');
const { record } = require('../fossano-verifica.js');
const { virtualReadings } = require('../cabina-parco-fonti.js');
const { sites } = require('../cabina-simulazione.js');

const january = buildYear(meteo, 31);
const annual = buildYear(meteo);
const epoch = Date.parse('2026-11-28T08:00:00Z');
const atReal = simulated => epoch + (simulated - annual.start) / speed;
const link = path => new URL(path, 'https://solar-oak-test.invalid');

function sheetAt(time, role, reference) {
  const payload = calendar(annual, epoch, link('/?ticket=' + reference), role, atReal(time));
  const jobs = payload.jobs.filter(job => job.at <= time)
    .map(job => ({ ...job, stage: job.stages.findLast(stage => stage.at <= time) }));
  return record({ payload, jobs, calendar: payload.calendar, day: payload.day, ledgerTime: time }, reference);
}

test('gennaio attraversa la mezzanotte mantenendo ticket, batteria e bilancio', () => {
  assert.equal(january.days.length, 31);
  const [first, second] = january.days;
  const firstJob = january.jobs[0];
  assert.equal(first.end, second.start);
  assert.equal(firstJob.id, 'RESA-01');
  assert.ok(firstJob.at < first.end && firstJob.complete > second.start && firstJob.verifiedAt > firstJob.complete);
  assert.equal(first.samples.at(-1).job, second.samples[0].job);
  assert.equal(first.samples.at(-1).pairs + 1, second.samples[0].pairs);
  assert.ok(second.samples[0].battery[0] < first.samples.at(-1).battery[0]);
  assert.deepEqual(first.totals, second.opening);
  assert.equal(firstJob.validMinutes, 30);
  assert.ok(firstJob.gain > 0 && firstJob.verificationWh > 0);
});

test('il motore esteso conserva gennaio e riconcilia perdite e recupero di 365 giorni', () => {
  assert.equal(annual.days.length, 365);
  assert.equal(annual.months.length, 12);
  assert.deepEqual(annual.days.slice(0, 31), january.days);
  assert.deepEqual(annual.months[0].totals, january.totals);
  assert.deepEqual(annual.months.reduce((totals, month) => add(totals, month.totals), empty()), annual.totals);
  assert.equal(annual.days.find(day => day.date === '2023-03-26').samples.length, 92);
  assert.equal(annual.days.find(day => day.date === '2023-10-29').samples.length, 100);
  assert.equal(annual.days.reduce((count, day) => count + day.samples.length, 0), 35040);
  const ids = new Set(annual.jobs.map(job => job.id));
  assert.equal(ids.size, annual.jobs.length);
  for (const [index, day] of annual.days.entries()) {
    assert.equal(day.totals.expected - day.totals.export, day.totals.losses.reduce((a, b) => a + b));
    assert.ok(day.samples.every(row => row.recovery >= 0 && row.recovery <= row.export - row.baseline));
    if (index) assert.deepEqual(day.opening, add(annual.days[index - 1].opening, annual.days[index - 1].totals));
  }
});

test('orologio, giornata e dati coincidono tra ruoli anche al cambio mese e alla chiusura', () => {
  const february = annual.days[31];
  for (const point of [annual.start, annual.days[1].start, february.start - 1, february.start, annual.end, annual.end + 3600000]) {
    const now = atReal(point);
    const cab = calendar(annual, epoch, link('/'), 'cabina', now);
    const performance = calendar(annual, epoch, link('/'), 'performance', now);
    const portal = calendar(annual, epoch, link('/'), 'customer', now);
    assert.deepEqual(cab.calendar, performance.calendar);
    assert.deepEqual(cab.calendar, portal.calendar);
    assert.equal(cab.day.date, portal.day.date);
    assert.equal(cab.site.id, 'demo-fossano-5mwp');
    assert.deepEqual(cab.day.samples.map(row => [row.export, row.recovery]), portal.day.samples.map(row => [row.export, row.recovery]));
    assert.equal(portal.day.opening.export, cab.day.opening.export);
    assert.equal(portal.day.opening.recovery, cab.day.opening.recovery);
    assert.equal('faults' in portal, false);
    assert.equal('losses' in portal.day.samples[0], false);
    assert.ok(portal.jobs.every(job => !('id' in job) && job.stages.every(stage => !('reason' in stage))));
  }
  assert.equal(calendar(annual, epoch, link('/'), 'cabina', atReal(february.start)).day.date, '2023-02-01');
  assert.equal(calendar(annual, epoch, link('/'), 'cabina', atReal(annual.end + 3600000)).calendar.closed, true);
  assert.equal(calendar(january, epoch, link('/?giorno=2023-02-01'), 'cabina', epoch), null);
});

test('le fonti virtuali usano il campione del turno e mostrano interruzione e ripristino senza confondere lo zero', () => {
  const day = annual.days.find(item => item.samples.some(row => row.missing >= 0));
  const missingIndex = day.samples.findIndex(row => row.missing >= 0);
  const inverter = day.samples[missingIndex].missing;
  const snapshot = (day, index) => virtualReadings({ day, count: index, calendar: { quarter: annual.quarter } }, sites);
  const at = index => day.start + index * annual.quarter;

  const night = snapshot(day, 0);
  assert.equal(night.groups[0].readings[0].value, 0);
  assert.equal(night.groups[2].readings[0].value, 0);
  assert.equal(night.groups[0].readings[0].latest, day.start);
  assert.deepEqual(night.groups[0].readings[0].gaps, []);

  const interrupted = snapshot(day, missingIndex);
  const signal = interrupted.groups[1].readings[inverter];
  assert.equal(interrupted.at, at(missingIndex));
  assert.equal(interrupted.intervalMinutes, 15);
  assert.ok(Number.isFinite(day.samples[missingIndex].inverters[inverter]));
  assert.equal(signal.value, null);
  assert.equal(signal.latest, at(missingIndex - 1));
  assert.deepEqual(signal.gaps, [{ from: at(missingIndex), through: at(missingIndex), count: 1 }]);
  assert.equal(interrupted.groups[0].readings[0].value, day.samples[missingIndex].export / 1000);
  assert.equal(interrupted.groups[2].readings[2].value, day.samples[missingIndex].gust);

  const restored = snapshot(day, missingIndex + 4);
  assert.deepEqual(restored.groups[1].readings[inverter].gaps,
    [{ from: at(missingIndex), through: at(missingIndex + 3), count: 4 }]);
  assert.equal(restored.groups[1].readings[inverter].latest, restored.at);
  assert.equal(restored.groups[1].readings[inverter].value, day.samples[missingIndex + 4].inverters[inverter] / 250);
  const newMonth = snapshot(annual.days[31], 0);
  assert.equal(newMonth.at, annual.days[31].start);
  assert.ok(newMonth.groups.every(group => group.readings.every(reading => reading.gaps.length === 0)));
});

test('lo storico usa i totali del gemello e include entrambi i giorni al cambio mese', () => {
  const summary = query => period(annual, new URLSearchParams(query));
  const month = summary('mese=2023-01');
  assert.equal(month.origin, 'simulazione');
  assert.equal(month.site.id, annual.site.id);
  assert.equal(month.days.length, 31);
  assert.equal(month.totals.energyWh, january.totals.export);
  assert.equal(month.totals.recoveryWh, january.totals.recovery);
  const change = summary('dal=2023-01-31&al=2023-02-01');
  assert.deepEqual(change.days.map(row => row.date), ['2023-01-31', '2023-02-01']);
  assert.deepEqual(change.days, [month.days.at(-1), summary('giorno=2023-02-01').days[0]]);
  assert.equal(change.totals.completed, 1);
  const missingDay = annual.days.find(day => day.samples.some(sample => sample.missing >= 0));
  assert.equal(summary('giorno=' + missingDay.date).totals.missing, missingDay.samples.filter(sample => sample.missing >= 0).length);
  for (const query of ['mese=2023-13', 'mese=2023-01&giorno=2023-01-31', 'giorno=2023-02-29',
    'dal=2023-02-02&al=2023-02-01', 'dal=2023-01-31', 'dal=2022-12-31&al=2023-01-01']) {
    assert.equal(summary(query), null);
  }
});

test('CL-06 espone la verifica allo stesso campione, con il confronto riservato alle viste interne', () => {
  const job = annual.jobs.find(item => item.mission === 'CL-06');
  for (const [role, id] of [['cabina', 'RESA-06'], ['performance', 'RESA-06'], ['customer', 'CL-06']]) {
    const pending = sheetAt(job.verifiedAt - annual.quarter, role, id);
    assert.equal(pending.outcome, 'in_verifica');
    assert.equal(pending.gain, null);
    assert.equal(pending.recoveryWh, null);
    assert.equal(pending.checkedAt, null);
    assert.equal(pending.comparison, null);
    const closed = sheetAt(job.verifiedAt, role, id);
    assert.equal(closed.site.id, 'demo-fossano-5mwp');
    assert.equal(closed.origin, 'simulazione');
    assert.equal(closed.sampleAt, job.verifiedAt);
    assert.equal(closed.outcome, 'confermato');
    assert.equal(closed.rows, 16);
    assert.equal(closed.gain, job.gain);
    if (role === 'customer') {
      assert.equal(closed.id, undefined);
      assert.equal(closed.comparison, null);
      assert.equal(closed.recoveryWh, null);
      assert.deepEqual(closed.windows, []);
      assert.ok(closed.stages.every(stage => !('reason' in stage)));
    } else {
      assert.equal(closed.recoveryWh, job.verificationWh);
      assert.equal(closed.windows.reduce((total, sample) => total + sample.minutes, 0), 30);
      assert.ok(Math.abs(closed.comparison.after.treated - closed.comparison.withoutCleaning - job.gain) < 1e-12);
    }
  }
});

test('il collegamento a una verifica precedente resta leggibile mentre il calendario avanza', () => {
  const time = annual.days[59].start + annual.quarter;
  const internal = sheetAt(time, 'performance', 'RESA-06');
  const client = sheetAt(time, 'customer', 'CL-06');
  assert.equal(internal.mission, 'CL-06');
  assert.equal(internal.gain, client.gain);
  assert.equal(sheetAt(time, 'customer', 'RESA-06'), null);
  assert.equal(sheetAt(annual.days[1].start, 'performance', 'RESA-06'), null);
});

test('un ticket inverter aperto dalla mappa resta raggiungibile anche dopo la chiusura', () => {
  const fault = annual.faults[0];
  const later = atReal(fault.end + 2 * 86400000);
  const direct = link('/?ticket=' + fault.id);
  assert.ok(!calendar(annual, epoch, link('/'), 'cabina', later).faults.some(item => item.id === fault.id));
  assert.deepEqual(calendar(annual, epoch, direct, 'cabina', later).faults.find(item => item.id === fault.id), fault);
  assert.ok(!calendar(annual, epoch, direct, 'cabina', atReal(annual.start)).faults.some(item => item.id === fault.id));
  assert.equal('faults' in calendar(annual, epoch, direct, 'customer', later), false);
});

test('una verifica sotto soglia con energia zero resta distinta da un dato assente', () => {
  const source = annual.jobs.find(item => item.verifiedAt !== null);
  const time = source.verifiedAt;
  const payload = calendar(annual, epoch, link('/'), 'performance', atReal(time));
  const job = { ...source, gain: 0, verificationWh: 0, outcome: 'sotto_soglia', stage: source.stages.at(-1) };
  const view = { payload, jobs: [job], calendar: payload.calendar, day: payload.day, ledgerTime: time };
  const zero = record(view, job.id);
  assert.equal(zero.outcome, 'sotto_soglia');
  assert.equal(zero.recoveryWh, 0);
  assert.equal(zero.gain, 0);
  const absent = record({ ...view, jobs: [{ ...job, gain: undefined, verificationWh: undefined }] }, job.id);
  assert.equal(absent.outcome, 'inconcludente');
  assert.equal(absent.recoveryWh, null);
  assert.equal(absent.gain, null);
});

test('il sole dell’anno è quello di un tracker', () => {
  assert.match(meteo.radiationSource, /trackingtype=1/);
  assert.equal(meteo.beam.length, 8760);
  assert.ok(meteo.beam.every((b, h) => b >= 0 && b <= meteo.hours[h][0]));
  const annuo = meteo.hours.reduce((s, h) => s + h[0], 0);
  assert.ok(annuo > 1736137 * 1.08 && annuo < 1736137 * 1.45); // 1 736 137 Wh/m² = piano fisso a 25°, file dell'11 dicembre
});

test('l’anno vivo va a velocità 12, il collaudo CL-06 a 60', () => {
  const { speed, replaySpeed, cl06 } = require('../netlify/lib/anno-fossano.cjs');
  assert.equal(speed, 12);
  assert.equal(replaySpeed, 60);
  assert.equal(cl06.period, (cl06.until - cl06.from) / 60 + 120000);
});

test('un giorno d’archivio si può fermare a un’ora precisa', () => {
  const run = buildYear(meteo);
  const roma = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const day = run.days.find(d => d.date === '2023-08-28');
  const view = calendar(run, Date.now(), link('/?giorno=2023-08-28&ora=16:00'), 'cabina');
  assert.equal(view.calendar.at, quarterAt(day, run.quarter, '16:00'));
  assert.equal(roma.format(view.calendar.at), '16:00');
  // oltre l'ultimo quarto d'ora del giorno non c'è niente: si torna a fine giornata
  assert.equal(quarterAt(day, run.quarter, '23:59'), day.end);
});

test('ora senza giorno o fuori formato si ignora', () => {
  const run = buildYear(meteo);
  for (const q of ['/?ora=16:00', '/?giorno=2023-08-28&ora=25:00', '/?giorno=2023-08-28&ora=7:5']) {
    const view = calendar(run, Date.now(), link(q), 'cabina');
    assert.ok(view);
    assert.equal(view.calendar.at, undefined);
  }
});

test('la decisione del rapporto di bordo porta la sua velocità: senza, si rifiuta', () => {
  const { approvedWindow } = require('./finestre_fossano.cjs');
  const board = require('./fossano-cl06-bordo.json');
  // rigenerato da roboclean_fossano.cjs --rapporti-collaudo, che registra la decisione all'anno vivo (12); prima 60
  assert.equal(board.speed, 12);
  const { speed: _ignored, ...senza } = board;
  assert.throws(() => approvedWindow(senza.decision, annual.start, Date.parse(require('../fossano-lancio.json').epochUtc), senza.speed), /velocit/);
  const window = approvedWindow(board.decision, annual.start, Date.parse(require('../fossano-lancio.json').epochUtc), board.speed);
  assert.equal(window.ticket, 'RESA-06');
  assert.ok(buildYear(meteo, 32, { window, boardReports: board.reports }).jobs.some(job => job.mission === 'CL-06'));
});
