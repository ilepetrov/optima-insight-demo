const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { prepare } = require('./prepara_netlify_performance.cjs');
const { calendar, speed } = require('../netlify/lib/anno-fossano.cjs');
const { exceptions } = require('../netlify/lib/eccezioni-fossano.cjs');

const year = buildYear(meteo, 35);
const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);
const origin = 'https://cabina-fossano.test';
const wall = at => epoch + (at - year.start) / speed;
const casesAt = at => exceptions(calendar(year, epoch, new URL(origin), 'cabina', wall(at))).cases;

test('il passaggio espone eccezioni e lavoro aperto dal campione del turno', () => {
  const job = year.jobs.find(job => job.stages.some(stage => stage.status.startsWith('Sospeso per')));
  const pause = job.stages.find(stage => stage.status.startsWith('Sospeso per'));
  assert.ok(casesAt(pause.at).find(item => item.id === job.id && item.kind === 'meteo'));
  const opened = casesAt(job.at).find(item => item.id === job.id);
  assert.equal(opened?.kind, 'lavoro');
  assert.ok(!casesAt(job.verifiedAt).some(item => item.id === job.id));
  const outage = year.faults[0];
  assert.ok(casesAt(outage.at).some(item => item.kind === 'guasto' && item.id === outage.id));
  assert.ok(!casesAt(outage.end).some(item => item.id === outage.id));
  const gap = year.days.find(day => day.samples.some(item => item.missing >= 0));
  const index = gap.samples.findIndex(item => item.missing >= 0);
  const missing = casesAt(gap.start + index * year.quarter).find(item => item.kind === 'dati');
  assert.match(missing.detail, /lettura inverter assente/i);
  assert.match(missing.action, /lettura valida/i);
  assert.equal('power' in missing, false);
});

test('la Cabina invia il campione del server, registra la nota e protegge la consegna', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const { default: cabina } = await import(pathToFileURL(path.join(release, 'functions/cabina-anno', 'index.mjs')).href);
  const outage = year.faults[0], time = wall(outage.at);
  t.mock.method(Date, 'now', () => time);
  const staff = 'Bearer operator.test.token', denied = 'Bearer client.test.token';
  const outbound = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.ok(url.endsWith('/fossano_consegne'));
    if (opts.headers.Authorization !== staff) {
      return Response.json({ code: '42501', message: 'Accesso riservato.' }, { status: 403 });
    }
    const rpc = JSON.parse(opts.body);
    assert.ok(rpc.p_cases.some(item => item.id === outage.id && item.kind === 'guasto'));
    assert.equal(rpc.p_at, new Date(outage.at).toISOString());
    return Response.json({ current: { at: rpc.p_at, cases: rpc.p_cases }, handover: [], received: rpc.p_action });
  });
  const url = origin + '/.netlify/functions/cabina-anno?consegne=1&giorno=2023-01-01';
  const read = token => cabina(new Request(url, { headers: token ? { Authorization: token } : {} }));
  const post = (body, from = origin) => cabina(new Request(url, {
    method: 'POST', body: JSON.stringify(body), headers: { Authorization: staff, Origin: from, 'Content-Type': 'application/json' },
  }));
  const change = { action: 'record', note: 'Controllare inverter al subentro', requestId: '00000000-0000-4000-8000-000000000002' };
  assert.equal((await read()).status, 401);
  assert.equal((await post(change, 'https://altro.test')).status, 403);
  assert.equal((await post({ ...change, note: ' ' })).status, 400);
  assert.equal(outbound.mock.calls.length, 0);
  assert.equal((await read(denied)).status, 403);
  assert.equal((await read(staff)).status, 200);
  const response = await post({ ...change, cases: [], owner: 'Scelto dal browser', at: '2023-01-01' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.received, 'record');
  assert.ok(result.current.cases.find(item => item.id === outage.id));
  assert.equal((await (await post({ action: 'ack', entry: 8 })).json()).received, 'ack');
});
