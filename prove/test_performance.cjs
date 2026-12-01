const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const engine = require('../cabina-simulazione.js');
const { simulated } = require('../cabina-parco-fonti.js');
const { selection, snapshot } = require('../performance-dati.js');
const { buildDataset, prepare } = require('./prepara_netlify_performance.cjs');

const dataset = buildDataset();
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-7, value + ' ≈ ' + expected);

test('il bilancio del parco usa la stessa energia del motore e riconcilia tutte le quote', () => {
  assert.equal(dataset.plant.mwp, 5);
  assert.equal(dataset.plant.rows, 100);
  assert.equal(dataset.ticket.id, 'RESA-01');
  assert.equal(dataset.ticket.mission, 'CL-01');
  const full = snapshot(dataset, dataset.to);
  const direct = engine.createSimulation().advanceTo(dataset.to);
  near(full.totals.exported, direct.energy * 1000);
  near(full.totals.gap, Object.values(full.totals.losses).reduce((total, value) => total + value, 0));
  assert.equal(full.totals.gap.toFixed(1), '758.5');
  assert.equal(full.totals.losses.grid.toFixed(1), '317.4');
  assert.ok(full.totals.losses.inverter > 0 && full.totals.losses.soil > 0);
  assert.equal(full.totals.missingInverterMinutes, 15);
  assert.equal(full.totals.coveredMinutes, dataset.to - dataset.from);
  near(full.recovered, direct.evidence.recoveredKwh);
  near(full.gain, .078);
  assert.equal(full.reports.length, 2);
});

test('il ticket resta sul turno e sul campione della Cabina e rispetta la finestra di verifica', () => {
  const source = simulated(engine, { clock: 0, key: 'turnotest' });
  const emitted = source.read(24_000);
  const params = new URLSearchParams({ turn: emitted.turnId, at: emitted.lastSample, ticket: 'RESA-01' });
  const control = selection(dataset, params);
  assert.equal(control.turn, 'turnotest-1');
  assert.equal(control.mode, 'cabina');
  assert.equal(control.at, emitted.lastSample);
  const same = snapshot(dataset, control.at);
  near(same.totals.exported, emitted.energy * 1000);
  assert.equal(same.recovered, null);
  assert.equal(same.status.status, emitted.cases.find(ticket => ticket.id === 'RESA-01').status);
  assert.equal(snapshot(dataset, dataset.evidence.verifiedAt - dataset.step).gain, null);
  assert.equal(snapshot(dataset, dataset.evidence.verifiedAt).verified, true);
  assert.equal(snapshot(dataset, dataset.to).recovered.toFixed(1), '11.9');
  params.set('view', 'finale');
  assert.equal(selection(dataset, params).mode, 'end');
  assert.equal(source.read(engine.turnSeconds * 1000).turnId, 'turnotest-2');
  assert.throws(() => selection(dataset, new URLSearchParams('ticket=OM-01')));
});

test('l’endpoint rilascia il turno solo a un profilo interno attivo', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE;
  const func = release ? path.join(release, 'functions', 'performance-turno') : prepare().functionDir;
  const handler = (await import(pathToFileURL(path.join(func, 'index.mjs')).href)).default;
  const request = (token, scenario = dataset.scenario, method = 'GET') =>
    new Request('http://localhost/.netlify/functions/performance-turno?scenario=' + scenario, {
      method, headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
  const outbound = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.ok(url.endsWith('/rest/v1/rpc/fossano_accesso'));
    assert.deepEqual(JSON.parse(opts.body), { p_site: dataset.plant.siteId });
    switch (opts.headers.Authorization) {
      case 'Bearer invalid.test.token': return new Response(null, { status: 401 });
      case 'Bearer partner.test.token': return Response.json(null);
      case 'Bearer owner.test.token': return Response.json({ site: dataset.plant.siteId, role: 'client' });
      case 'Bearer internal.test.token': return Response.json({ site: dataset.plant.siteId, role: 'analyst', name: 'Collaudo' });
      default: throw new Error('Token di collaudo inatteso');
    }
  });
  assert.equal((await handler(request())).status, 401);
  assert.equal((await handler(request('test', dataset.scenario, 'POST'))).status, 405);
  assert.equal(outbound.mock.calls.length, 0);
  assert.equal((await handler(request('invalid.test.token'))).status, 401);
  assert.equal((await handler(request('partner.test.token'))).status, 403);
  assert.equal((await handler(request('owner.test.token'))).status, 403);
  assert.equal((await handler(request('internal.test.token', 'versione-storica'))).status, 404);
  const ok = await handler(request('internal.test.token'));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  const result = await ok.json();
  assert.equal(result.viewer, 'Collaudo');
  assert.equal(result.dataset.engineHash, dataset.engineHash);
  assert.equal(result.dataset.samples.length, dataset.samples.length);
});
