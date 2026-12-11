const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { approvedWindow, interventionSlots } = require('./finestre_fossano.cjs');
const { prepare } = require('./prepara_netlify_performance.cjs');
const { calendar, speed } = require('../netlify/lib/anno-fossano.cjs');
const { record } = require('../fossano-verifica.js');

const site = 'demo-fossano-5mwp';
const days = 35;
const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);
const baseline = buildYear(meteo, days);
const reference = baseline.jobs.find(job => job.mission === 'CL-06');
const [first, alternative] = interventionSlots(baseline, epoch).filter(slot => slot.ticket === reference.id);
const wallTime = at => epoch + (at - baseline.start) / speed;
const iso = at => new Date(at).toISOString();
const origin = 'https://gemello-fossano.test';
const request = (name, params, headers) => new Request(origin + '/.netlify/functions/' + name + '?' + new URLSearchParams(params), { headers });

function receipt(slot, kind, at) {
  return { ticket: reference.id, mission: reference.mission, sector: slot.sector, rows: slot.rows,
    kind, startsAt: iso(slot.opens), endsAt: iso(slot.closes), at: iso(wallTime(at)) };
}

function sampleAt(view, at, id) {
  const cutoff = Math.min(at, view.day.end - 1);
  const jobs = view.jobs.filter(job => job.at <= cutoff).map(job => ({
    ...job, stage: job.stages.findLast(stage => stage.at <= cutoff),
  }));
  return record({ ...view, payload: view, jobs, ledgerTime: cutoff }, id);
}

test('una riprogrammazione cambia esecuzione, produzione e verifica sulla stessa sequenza meteo', async t => {
  const initial = receipt(first, 'approve', reference.at + baseline.quarter);
  const changed = receipt(alternative, 'reschedule', reference.at + 2 * baseline.quarter);
  const original = prepare({ days, epoch, decision: initial });
  const rescheduled = prepare({ days, epoch, decision: changed });
  const load = (release, name, file) => path.join(release.release, 'functions', name, file);
  const simulate = release => require(load(release, 'cabina-anno', 'anno-generato.cjs'));
  const a = simulate(original), b = simulate(rescheduled);
  const job = run => run.jobs.find(item => item.id === reference.id);
  const start = run => job(run).stages.find(stage => stage.status === 'In esecuzione').at;
  assert.deepEqual(a.days.filter(day => day.end <= reference.at), b.days.filter(day => day.end <= reference.at));
  const preMission = a.days.find(day => day.start <= reference.at && reference.at < day.end);
  const sameDay = b.days.find(day => day.date === preMission.date);
  const elapsed = (reference.at - preMission.start) / baseline.quarter;
  assert.deepEqual(preMission.samples.slice(0, elapsed), sameDay.samples.slice(0, elapsed));
  assert.equal(start(a), first.opens);
  assert.equal(start(b), alternative.opens);
  assert.equal(job(a).complete, first.closes);
  assert.equal(job(b).complete, alternative.closes);
  assert.ok(job(a).verifiedAt < job(b).verifiedAt);
  assert.ok(job(a).verifiedAt < alternative.opens);
  assert.equal(job(a).outcome, 'confermato');
  assert.equal(job(b).outcome, 'confermato');

  const staff = 'operator.test.token', customer = 'client.test.token';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    assert.equal(target.hostname, 'auth.fossano.test');
    const rpc = target.pathname.split('/').at(-1);
    if (rpc === 'fossano_accesso') {
      const token = options.headers.Authorization;
      assert.match(token, /^Bearer (operator|client)\.test\.token$/);
      return Response.json({ site, role: token === 'Bearer ' + staff ? 'operator' : 'client' });
    }
    if (rpc === 'fossano_ticket_stati') return Response.json({});
    if (rpc === 'fossano_pianificazione') return Response.json({ orders: [] });
    throw new Error('Richiesta esterna inattesa nel collaudo di Fossano');
  });
  const day = a.days.find(item => item.start <= job(a).verifiedAt && job(a).verifiedAt < item.end);
  const now = job(a).verifiedAt + a.quarter;
  const get = async (release, day) => {
    const op = { Authorization: 'Bearer ' + staff };
    const client = { Cookie: '__Host-solar-oak-portale=' + customer };
    return Promise.all([
      ['cabina-anno', { pilota: '1', giorno: day, ticket: reference.id }, op],
      ['performance-turno', { anno: '1', giorno: day, ticket: reference.id }, op],
      ['portale-cliente', { anno: '1', giorno: day, ticket: reference.mission }, client],
    ].map(async ([name, params, headers]) => {
      const { default: handler } = await import(pathToFileURL(load(release, name, 'index.mjs')).href);
      const response = await handler(request(name, params, headers));
      assert.equal(response.status, 200);
      return response.json();
    }));
  };
  const series = (view, at) => view.day.samples
    .slice(0, Math.floor((at - view.day.start) / baseline.quarter))
    .map(sample => [sample.export, sample.recovery]);

  const [approvedViews, delayedViews, laterViews] = await Promise.all([
    get(original, day.date), get(rescheduled, day.date), get(rescheduled, b.days.find(item => item.start <= job(b).verifiedAt && job(b).verifiedAt < item.end).date),
  ]);
  for (const [views, at, outcome] of [[approvedViews, now, 'confermato'], [delayedViews, now, 'in_attesa'],
    [laterViews, job(b).verifiedAt, 'confermato']]) {
    assert.deepEqual(series(views[0], at), series(views[1], at));
    assert.deepEqual(series(views[0], at), series(views[2], at));
    const sheets = views.map((view, index) => sampleAt(view, at, index === 2 ? reference.mission : reference.id));
    assert.ok(sheets.every(sheet => sheet.site.id === site && sheet.outcome === outcome && sheet.sampleAt === at));
    assert.deepEqual(sheets.map(sheet => sheet.gain), [sheets[0].gain, sheets[0].gain, sheets[0].gain]);
    assert.equal(sheets[2].comparison, null);
    assert.equal(sheets[2].id, undefined);
    assert.equal(sheets[2].recoveryWh, null);
  }
  const approved = series(approvedViews[0], now), delayed = series(delayedViews[0], now);
  assert.ok(approved.reduce((wh, row, index) => wh + row[0] - delayed[index][0], 0) > 0);
  assert.ok(approved.at(-1)[1] > delayed.at(-1)[1]);
  for (const run of [a, b]) {
    assert.equal(run.totals.expected - run.totals.export, run.totals.losses.reduce((total, loss) => total + loss, 0));
  }
});

test('il vento successivo all’approvazione interrompe l’ordine senza creare un esito verificato', () => {
  const decision = receipt(alternative, 'reschedule', reference.at + 2 * baseline.quarter);
  const window = approvedWindow(decision, baseline.start, epoch, speed);
  const firstHour = (alternative.opens - meteo.start) / 3600000;
  assert.equal(firstHour % 1, 0);
  const hours = [...meteo.hours];
  const [poa, temperature] = hours[firstHour];
  hours[firstHour] = [poa, temperature, 6];
  const run = buildYear({ ...meteo, hours }, days, { window });
  const job = run.jobs.find(item => item.id === reference.id);
  const paused = job.stages.find(stage => stage.status === 'Sospeso per vento');
  assert.equal(paused.at, alternative.opens);
  assert.deepEqual(job.stages.at(-1), {
    at: alternative.closes, rows: 8, status: 'Da riprogrammare',
    reason: 'Finestra approvata terminata. I filari ancora da pulire richiedono una nuova pianificazione.',
  });
  assert.equal(job.complete, null);
  assert.equal(job.verifiedAt, null);
  assert.equal(job.verificationWh, 0);
  assert.deepEqual(run.jobs.filter(item => item.at >= alternative.closes), []);
  const portal = calendar(run, epoch, new URL('/?ticket=' + reference.mission, origin), 'customer', wallTime(alternative.closes));
  const sheet = sampleAt(portal, alternative.closes, reference.mission);
  assert.equal(sheet.execution, 'Da riprogrammare');
  assert.equal(sheet.checkedAt, null);
  assert.equal(sheet.gain, null);
});

test('il collaudo rifiuta decisioni tardive e assegnazioni appartenenti a un altro settore', () => {
  const decision = receipt(alternative, 'reschedule', reference.at);
  assert.throws(() => approvedWindow({ ...decision, at: iso(wallTime(alternative.opens + baseline.quarter)) }, baseline.start, epoch, speed),
    /incompatibile con il calendario/);
  const window = approvedWindow({ ...decision, sector: 'E' }, baseline.start, epoch, speed);
  assert.throws(() => buildYear(meteo, days, { window }), /non corrisponde al ticket/);
});

test('le file di Fossano sono nord-sud e stanno nei loro settori', () => {
  const { sites, rowPitch } = require('../cabina-simulazione.js');
  for (const site of sites) for (const row of site.rows) {
    assert.equal(row.a[0], row.b[0]);
    assert.ok(row.a[0] >= site.x && row.b[0] + 2 * 1.956 <= site.x + site.width);
    assert.ok(row.a[1] >= site.y && row.b[1] <= site.y + site.depth);
  }
  // Tolleranza: in virgola mobile 41,8 − 32 dà 9,799999999999997, non 9,8.
  assert.ok(Math.abs(sites[0].rows[2].a[0] - sites[0].rows[0].a[0] - rowPitch) < 1e-9);
  const { TRACKER } = require('../netlify/lib/fossano-tracker.js');
  assert.equal(TRACKER.gcr, (2 * require('../cabina-simulazione.js').stripWidth) / rowPitch);
});

// La vista dell'anno della Cabina è uno script del browser: lo si carica con un window finto.
function cabinaAnno() {
  const fs = require('node:fs'), vm = require('node:vm');
  const window = { SolarOakAnno: {}, SolarOakDemo: require('../cabina-simulazione.js') };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../cabina-fossano-anno.js'), 'utf8'), { window });
  return window.SolarOakCabinaAnno;
}

test('nella vista dell’anno ogni RoboClean percorre le sue file senza salti', () => {
  const plant = require('../cabina-simulazione.js');
  const { cleaningPoint } = cabinaAnno();
  for (const site of plant.sites) for (const unit of [0, 1]) {
    const worked = [];
    for (let pairs = 0; pairs < 8; pairs++) {
      const start = cleaningPoint(site.rows, unit, pairs, 0), end = cleaningPoint(site.rows, unit, pairs, 1);
      const { a, b } = start.row;
      assert.equal(end.row, start.row);
      assert.ok(Math.abs(Math.hypot(end.x - start.x, end.y - start.y) - Math.hypot(b[0] - a[0], b[1] - a[1])) < 1e-9);
      if (pairs) {
        const before = cleaningPoint(site.rows, unit, pairs - 1, 1);
        assert.ok(Math.hypot(start.x - before.x, start.y - before.y) <= plant.rowPitch + 1e-9,
          site.id + ' RoboClean ' + unit + ': salto prima di ' + start.row.id);
      }
      worked.push(start.row.id);
    }
    assert.deepEqual(worked.sort(), site.rows.slice(unit * 8, unit * 8 + 8).map(row => row.id));
  }
});

test('nella vista dell’anno le file verdi sono quelle già pulite da ciascun RoboClean', () => {
  const { sites } = require('../cabina-simulazione.js');
  const { cleaningPoint, cleanedRows } = cabinaAnno();
  for (const site of sites) for (let pairs = 0; pairs <= 8; pairs++) {
    const cleaned = cleanedRows(site.rows, pairs * 2);
    assert.equal(cleaned.length, pairs * 2);
    for (const unit of [0, 1]) {
      const own = site.rows.slice(unit * 8, unit * 8 + 8).map(row => row.id);
      assert.equal(cleaned.filter(id => own.includes(id)).length, pairs, site.id + ' RoboClean ' + unit + ' dopo ' + pairs + ' file');
      if (pairs) assert.ok(cleaned.includes(cleaningPoint(site.rows, unit, pairs - 1, 0).row.id));
      if (pairs < 8) assert.ok(!cleaned.includes(cleaningPoint(site.rows, unit, pairs, 0).row.id));
    }
  }
});
