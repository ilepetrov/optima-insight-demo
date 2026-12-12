const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { runInNewContext } = require('node:vm');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { scenario, inputForBoard, runBoard } = require('./roboclean_fossano.cjs');
const { prepare } = require('./prepara_netlify_performance.cjs');
const { calendar, speed } = require('../netlify/lib/anno-fossano.cjs');
const { exceptions } = require('../netlify/lib/eccezioni-fossano.cjs');
const { record } = require('../fossano-verifica.js');
const { sites } = require('../cabina-simulazione.js');

const days = 35;
const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);
const baseline = buildYear(meteo, days);
const { decision, window } = scenario(baseline, epoch);
const origin = 'https://banco-fossano.test';
const wallTime = at => epoch + (at - baseline.start) / speed;

function frame(payload, at) {
  const count = Math.floor((at - payload.day.start) / payload.calendar.quarter);
  const sample = payload.day.samples[count];
  const jobs = payload.jobs.filter(job => job.at <= at).map(job => {
    const stage = job.stages.findLast(stage => stage.at <= at);
    return { ...job, stage: job.order === sample.job ? { ...stage, rows: sample.pairs * 2 } : stage };
  });
  return { payload, jobs, day: payload.day, calendar: payload.calendar, ledgerTime: at };
}

function proofMarkup(view, role, reference) {
  const sandbox = { window: {}, location: new URL(origin), URL };
  for (const name of ['fossano-anno.js', 'fossano-verifica.js']) {
    runInNewContext(readFileSync(path.join(__dirname, '..', name), 'utf8'), sandbox);
  }
  return sandbox.window.SolarOakVerifica.markup(view, reference, role);
}

test('CL-06 eseguita dal bordo via HTTP alimenta i rapporti e la verifica delle tre piattaforme', t => {
  const reports = runBoard(inputForBoard(baseline, window));
  assert.equal(reports.length, 2);
  assert.deepEqual(reports.map(report => report.retry), [1, 0]);
  assert.deepEqual(reports.map(report => report.completedRows.length), [8, 8]);
  assert.ok(reports.every(report => report.outcome === 'completata' && report.samples > 100
    && report.missionKwh > 0 && report.telemetry.some(point => point.mode === 'CLEAN')));
  // il bordo lavora con gli assi scambiati: riportata nel parco, la telemetria in pulizia sta sulla sua fila nord-sud
  const rows = new Map(sites.flatMap(site => site.rows).map(row => [row.id, row]));
  assert.ok(reports.every(report => report.telemetry.filter(point => point.mode === 'CLEAN').every(({ x, y, row: id }) =>
    x === rows.get(id).a[0] && y >= rows.get(id).a[1] && y <= rows.get(id).b[1])));
  return verifyRelease(t, reports);
});

async function verifyRelease(t, reports) {
  const stage = prepare({ days, epoch, decision, boardReports: reports });
  const staff = 'operatore.test.token', customer = 'cliente.test.token';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    assert.equal(target.hostname, 'auth.fossano.test');
    if (target.pathname.endsWith('/fossano_accesso')) {
      const role = options.headers.Authorization === 'Bearer ' + staff ? 'operator' : 'client';
      return Response.json({ site: baseline.site.id, role });
    }
    if (target.pathname.endsWith('/fossano_ticket_stati')) return Response.json({});
    if (target.pathname.endsWith('/fossano_pianificazione')) return Response.json({ orders: [] });
    throw new Error('Chiamata inattesa fuori dal banco di collaudo');
  });
  const paths = ['cabina-anno', 'performance-turno', 'portale-cliente'];
  const functions = await Promise.all(paths.map(name =>
    import(pathToFileURL(path.join(stage.release, 'functions', name, 'index.mjs')).href)));
  const get = (i, params, headers) => functions[i].default(new Request(origin + '/.netlify/functions/' + paths[i] + '?' + new URLSearchParams(params), { headers }));
  const staffHeaders = { Authorization: 'Bearer ' + staff };
  const giorno = '2023-02-01';
  const views = await Promise.all([
    get(0, { pilota: '1', giorno, ticket: decision.ticket }, staffHeaders),
    get(1, { anno: '1', giorno, ticket: decision.ticket }, staffHeaders),
    get(2, { anno: '1', giorno, ticket: decision.mission }, { Cookie: '__Host-solar-oak-portale=' + customer }),
  ].map(async res => {
    const response = await res;
    assert.equal(response.status, 200);
    return response.json();
  }));
  const [cabina, performance, portal] = views;
  const job = view => view.jobs.find(job => job.mission === decision.mission);
  const internal = job(cabina);
  const latest = Math.max(...reports.map(report => report.endedAt));
  assert.equal(internal.complete, latest);
  assert.equal(internal.board.reports.length, 2);
  assert.equal(internal.board.reports[0].reportId, 'R-CL-06-RC-01');
  assert.equal('raw' in internal.board.reports[0], false);
  assert.equal(internal.verifiedAt > internal.complete, true);
  assert.equal(internal.outcome, 'confermato');
  assert.deepEqual(job(performance), internal);
  assert.deepEqual(job(portal).board.reports, reports.map(report => ({ rows: 8, endedAt: report.endedAt })));
  const energy = view => view.day.samples.map(sample => [sample.export, sample.recovery]);
  assert.deepEqual(energy(cabina), energy(performance));
  assert.deepEqual(energy(cabina), energy(portal));

  for (const [when, count, status] of [[window.opens + baseline.quarter, 0, 'in_attesa'],
    [window.opens + 4 * baseline.quarter, 2, 'in_verifica'], [internal.verifiedAt, 2, 'confermato']]) {
    const frames = views.map(view => frame(view, when));
    const refs = [decision.ticket, decision.ticket, decision.mission];
    assert.deepEqual(frames.map((f, i) => record(f, refs[i]).reports.length), Array(3).fill(count));
    assert.deepEqual(frames.map((f, i) => record(f, refs[i]).outcome), Array(3).fill(status));
    if (status === 'in_verifica') assert.deepEqual(frames.map((f, i) => record(f, refs[i]).rows), [16, 16, 16]);
  }
  for (const [view, role, id] of [[cabina, 'cabina', decision.ticket], [performance, 'performance', decision.ticket],
    [portal, 'customer', decision.mission]]) {
    const markup = proofMarkup(frame(view, internal.verifiedAt), role, id);
    assert.match(markup, /2 \/ 2 ricevuti/);
    assert.match(markup, /16 \/ 16/);
    if (role === 'customer') assert.doesNotMatch(markup, /R-CL-06-RC-01|RoboClean 01/);
    else assert.match(markup, /R-CL-06-RC-01/);
  }
  t.diagnostic(JSON.stringify({ fine: new Date(latest).toISOString(), verifica: new Date(internal.verifiedAt).toISOString(),
    campioni: reports.reduce((count, report) => count + report.samples, 0), recuperoWh: internal.verificationWh }));
}

test('il rapporto del bordo con vento forte lascia CL-06 parziale su tutte le viste', () => {
  const input = inputForBoard(baseline, window);
  input.wind = input.wind.map(([second, gust]) => [second, second >= 900 ? 18 : gust]);
  const reports = runBoard(input);
  assert.ok(reports.every(report => report.outcome === 'interrotta' && /vento/.test(report.reason)));
  const rows = reports.reduce((count, report) => count + report.completedRows.length, 0);
  assert.ok(rows > 0 && rows < window.rows);
  const year = buildYear(meteo, days, { window, boardReports: reports });
  const job = year.jobs.find(job => job.mission === decision.mission);
  assert.equal(job.complete, null);
  assert.equal(job.verifiedAt, null);
  assert.equal(job.stages.at(-1).status, 'Da riprogrammare');
  assert.equal(job.stages.at(-1).rows, rows);
  const time = window.closes + baseline.quarter;
  for (const role of ['cabina', 'performance', 'customer']) {
    const reference = role === 'customer' ? decision.mission : decision.ticket;
    const payload = calendar(year, epoch, new URL('/?ticket=' + reference, origin), role, wallTime(time));
    const proof = record(frame(payload, time), reference);
    assert.equal(proof.reports.length, 2);
    assert.equal(proof.rows, rows);
    assert.equal(proof.execution, 'Da riprogrammare');
    assert.equal(proof.gain, null);
    assert.equal(proof.recoveryWh, null);
    if (role === 'cabina') {
      const exception = exceptions(payload).cases.find(item => item.id === reference);
      assert.equal(exception.kind, 'incompleto');
      assert.match(exception.detail, new RegExp(rows + ' / 16 filari'));
      assert.match(exception.action, /ripianificare i filari/);
    }
  }
});
