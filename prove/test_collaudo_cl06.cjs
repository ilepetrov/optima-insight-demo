const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { prepare } = require('./prepara_netlify_performance.cjs');
const { cl06, replaySpeed, wind } = require('../netlify/lib/anno-fossano.cjs');
const { position } = require('../netlify/lib/tempo-fossano.js');
const { record } = require('../fossano-verifica.js');

test('lo stesso accesso avvia CL-06 e mantiene le tre piattaforme sullo stesso campione al cambio data e al riavvio', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const definitions = [
    ['cabina-anno', 'RESA-06', { Authorization: 'Bearer account.test.token' }],
    ['performance-turno', 'RESA-06', { Authorization: 'Bearer account.test.token' }],
    ['portale-cliente', 'CL-06', { Cookie: '__Host-solar-oak-portale=account.test.token' }],
  ];
  const handlers = await Promise.all(definitions.map(([name]) =>
    import(pathToFileURL(path.join(release, 'functions', name, 'index.mjs')).href).then(module => module.default)));
  const origin = 'https://fossano-collaudo.test/.netlify/functions/';
  const anchor = Date.parse('2026-11-29T10:00:00Z');
  let now = anchor, clockReads = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer account.test.token');
    if (url.endsWith('/fossano_accesso')) return Response.json({ site: 'demo-fossano-5mwp', role: 'admin' });
    if (url.endsWith('/fossano_collaudo_cl06')) {
      clockReads++;
      assert.deepEqual(JSON.parse(options.body), {});
      return Response.json({ anchor });
    }
    throw Error('Richiesta inattesa durante il collaudo');
  });
  function request(i, headers, query = '') {
    const [name, id, saved] = definitions[i];
    return handlers[i](new Request(origin + name + '?collaudo=cl06&ticket=' + id + query, { headers: headers ?? saved }));
  }
  for (const i of [0, 1, 2]) assert.equal((await request(i, {})).status, 401);
  assert.equal(clockReads, 0);

  const readings = async simulatedAt => {
    now = anchor + (simulatedAt - cl06.from) / replaySpeed;
    return scan();
  };
  async function scan() {
    return Promise.all(definitions.map(async ([, id], i) => {
      const response = await request(i, undefined, i === 1 ? '&giorno=2023-01-01' : '');
      assert.equal(response.status, 200);
      assert.match(response.headers.get('Cache-Control'), /no-store/);
      const view = await response.json();
      const at = position(view.calendar, now);
      const count = Math.floor((at - view.day.start) / view.calendar.quarter);
      const sample = view.day.samples[count];
      const ledgerTime = view.day.start + count * view.calendar.quarter;
      const jobs = view.jobs.map(job => ({ ...job, stage: {
        ...job.stages.findLast(stage => stage.at <= ledgerTime),
        ...(job.order === sample.job ? { rows: sample.pairs * 2 } : {}),
      } }));
      return { view, instant: ledgerTime, sample: [sample.export, sample.recovery],
        proof: record({ payload: view, calendar: view.calendar, jobs, day: view.day, ledgerTime }, id) };
    }));
  }
  const check = (views, { day, rows, outcome, reports }) => {
    assert.deepEqual(views.map(v => v.view.day.date), Array(3).fill(day));
    assert.deepEqual(views.map(v => v.view.calendar.replay.anchor), Array(3).fill(anchor));
    assert.deepEqual(views.map(v => v.proof.rows), Array(3).fill(rows));
    assert.deepEqual(views.map(v => v.proof.outcome), Array(3).fill(outcome));
    assert.deepEqual(views.map(v => v.proof.reports.length), Array(3).fill(reports));
    assert.deepEqual(views.map(v => v.sample), Array(3).fill(views[0].sample));
    // 2422 Wh col sole PVGIS a tracker (9d930f4); prima 2530
    assert.deepEqual(views.map(v => v.proof.recoveryWh), Array(3).fill(outcome === 'confermato' ? 2422 : null));
    assert.ok(views.every(v => v.instant === views[0].instant && v.proof.mission === 'CL-06'));
    assert.equal(views[2].view.jobs[0].board.reports[0].reportId, undefined);
    assert.equal(views[0].view.work, undefined);
  };
  check(await readings(cl06.from), { day: '2023-01-31', rows: 0, outcome: 'in_attesa', reports: 0 });
  const active = await readings(Date.parse('2023-02-01T00:30:00Z'));
  assert.equal(active[0].proof.execution, 'In esecuzione');
  assert.equal(active[2].proof.execution, 'In corso');
  assert.ok(active[0].proof.rows > 0 && active[0].proof.rows < 16);
  check(active, { day: '2023-02-01', rows: active[0].proof.rows, outcome: 'in_attesa', reports: 0 });
  check(await readings(Date.parse('2023-02-01T01:00:00Z')), { day: '2023-02-01', rows: 16, outcome: 'in_verifica', reports: 2 });
  const verified = await readings(Date.parse('2023-02-01T08:30:00Z'));
  check(verified, { day: '2023-02-01', rows: 16, outcome: 'confermato', reports: 2 });
  assert.equal(verified[0].proof.recoveryWh, 2422);
  assert.ok(verified[0].view.previous?.day.date === '2023-01-31');
  now = anchor + cl06.period - 1;
  check(await scan(), { day: '2023-02-01', rows: 16, outcome: 'confermato', reports: 2 });
  now++;
  check(await scan(), { day: '2023-01-31', rows: 0, outcome: 'in_attesa', reports: 0 });
  assert.equal(clockReads, 18);
});

test('la raffica sospende CL-06 e porta lo stesso caso incompleto al passaggio di consegne', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const names = ['cabina-anno', 'performance-turno', 'portale-cliente'];
  const handlers = await Promise.all(names.map(name =>
    import(pathToFileURL(path.join(release, 'functions', name, 'index.mjs')).href).then(module => module.default)));
  const origin = 'https://fossano-collaudo.test';
  const anchor = Date.parse('2026-11-29T10:00:00Z');
  let now = anchor;
  let caseSent;
  t.mock.method(Date, 'now', () => now);
  const rpc = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const role = options.headers.Authorization.includes('client.test.token') ? 'client' : 'admin';
    if (url.endsWith('/fossano_accesso')) return Response.json({ site: 'demo-fossano-5mwp', role });
    if (url.endsWith('/fossano_collaudo_cl06_vento')) {
      assert.deepEqual(JSON.parse(options.body), {});
      return Response.json({ anchor });
    }
    assert.ok(url.endsWith('/fossano_consegne'));
    assert.equal(role, 'admin');
    caseSent = JSON.parse(options.body);
    assert.equal(caseSent.p_scope, 'cl06-vento');
    return Response.json({ scope: caseSent.p_scope, current: { at: caseSent.p_at, cases: caseSent.p_cases }, handover: [] });
  });
  const get = (index, query = '', opts = {}) => handlers[index](new Request(
    `${origin}/.netlify/functions/${names[index]}?collaudo=cl06-vento${query}`, opts));
  const staff = { Authorization: 'Bearer admin.test.token' };
  const customer = { Cookie: '__Host-solar-oak-portale=client.test.token' };
  assert.equal((await get(0, '&consegne=1')).status, 401);
  assert.equal((await get(2)).status, 401);
  assert.equal(rpc.mock.calls.length, 0);
  assert.equal((await get(0, '&consegne=1', { headers: { Authorization: 'Bearer client.test.token' } })).status, 403);
  assert.equal(rpc.mock.calls.length, 1);

  async function read(elapsed) {
    now = anchor + elapsed;
    return Promise.all(names.map(async (_, index) => {
      const response = await get(index, '&giorno=2023-01-01', { headers: index === 2 ? customer : staff });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.calendar.replay.anchor, anchor);
      assert.equal(payload.calendar.replay.id, wind.id);
      const { calendar, day } = payload;
      const quarter = Math.floor((position(calendar, now) - day.start) / calendar.quarter);
      const sample = day.samples[quarter];
      const ledgerTime = day.start + quarter * calendar.quarter;
      const jobs = payload.jobs.map(job => ({ ...job, stage: job.stages.findLast(stage => stage.at <= ledgerTime) }));
      const proof = record({ payload, calendar, day, ledgerTime, jobs }, index === 2 ? 'CL-06' : 'RESA-06');
      return { day: day.date, proof, sample };
    }));
  }
  const start = await read(0);
  assert.ok(start.every(view => view.day === '2023-01-31' && view.proof.rows === 0));
  const gust = await read(90000);
  assert.deepEqual(gust.map(view => view.proof.execution), ['Sospeso per vento', 'Sospeso per vento', 'Sospesa per vento']);
  assert.equal(gust[0].sample.gust, 18);
  const paused = await get(0, '&consegne=1', { headers: staff });
  assert.equal(paused.status, 200);
  assert.ok(caseSent.p_cases.some(item => item.id === 'RESA-06' && item.kind === 'meteo'));

  const terminal = await read(105000);
  for (const { day, proof, sample } of terminal) {
    assert.equal(day, '2023-02-01');
    assert.equal(proof.execution, 'Da riprogrammare');
    assert.equal(proof.rows, 4);
    assert.equal(proof.treatedRows, 16);
    assert.equal(proof.reports.length, 2);
    assert.equal(proof.recoveryWh, null);
    assert.deepEqual([sample.export, sample.recovery], [terminal[0].sample.export, terminal[0].sample.recovery]);
  }
  assert.equal(terminal[2].proof.reports[0].reportId, undefined);
  const saved = await get(0, '&consegne=1', {
    method: 'POST', headers: { ...staff, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'record', requestId: '00000000-0000-4000-8000-000000000006',
      note: 'Attendere una finestra meteo idonea per i 12 filari rimanenti.', p_scope: 'pilota', p_cases: [], p_at: '2023-01-01' }),
  });
  assert.equal(saved.status, 200);
  assert.equal(caseSent.p_at, '2023-02-01T00:30:00.000Z');
  assert.equal(caseSent.p_action, 'record');
  assert.ok(caseSent.p_cases.some(item => item.id === 'RESA-06' && item.kind === 'incompleto' && /4 \/ 16/.test(item.detail)));
  assert.ok((await read(wind.period)).every(view => view.day === '2023-01-31' && view.proof.rows === 0));
});
