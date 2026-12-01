const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildDataset, prepare } = require('./prepara_netlify_performance.cjs');
const { snapshot, customerSnapshot } = require('../performance-dati.js');

const origin = 'https://portale-collaudo.invalid';
const endpoint = origin + '/.netlify/functions/portale-cliente';

test('l’account abilitato apre Fossano con la sessione verificata da Performance', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE ?? prepare().release;
  const load = async name => (await import(pathToFileURL(path.join(release, 'functions', name, 'index.mjs')).href)).default;
  const handler = await load('portale-cliente');
  const performance = await load('performance-turno');
  const account = { site: 'demo-fossano-5mwp', role: 'admin' };
  const valid = 'owner.test.fixture';
  let isActive = true;
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/rest/v1/rpc/fossano_accesso');
    assert.deepEqual(JSON.parse(options.body), { p_site: account.site });
    switch (options.headers.Authorization) {
      case 'Bearer ' + valid: return Response.json(isActive ? account : null);
      case 'Bearer staff.test.fixture': return Response.json({ ...account, role: 'operator' });
      case 'Bearer partner.test.fixture': return Response.json({ site: 'altro-parco', role: 'client' });
      case 'Bearer invalid.test.fixture': return new Response(null, { status: 401 });
      case 'Bearer unavailable.test.fixture': return new Response(null, { status: 503 });
      default: assert.fail('Token di collaudo inatteso');
    }
  });
  const post = (token, incoming = origin, action = 'login-account') => handler(new Request(endpoint, {
    method: 'POST', headers: { Origin: incoming, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  }));
  const get = (suffix, cookie) => handler(new Request(endpoint + suffix, { headers: { Cookie: cookie } }));

  assert.equal((await post(valid, 'https://altra-origine.invalid')).status, 403);
  assert.equal((await post('mancante')).status, 401);
  assert.equal(calls.mock.calls.length, 0);
  assert.equal((await post('invalid.test.fixture')).status, 401);
  assert.equal((await post('unavailable.test.fixture')).status, 503);
  for (const token of ['staff.test.fixture', 'partner.test.fixture']) {
    const denied = await post(token);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('Set-Cookie'), null);
  }

  const login = await post(valid);
  assert.equal(login.status, 200);
  const header = login.headers.get('set-cookie');
  assert.match(header, /^__Host-solar-oak-portale=owner\.test\.fixture/);
  assert.match(header, /Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600/);
  const cookie = header.split(';')[0];
  assert.equal((await get('?site_id=altro-parco', cookie)).status, 404);
  assert.equal((await get('?scenario=altro-modello', cookie)).status, 404);
  assert.equal((await performance(new Request(origin + '/.netlify/functions/performance-turno', {
    headers: { Cookie: cookie },
  }))).status, 401);

  const response = await get('?live=1&scenario=fossano-5mwp-v1', cookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const timeline = await response.json();
  assert.deepEqual(Object.keys(timeline).sort(), ['period','production','scenario','site','source','stages']);
  assert.deepEqual(timeline.site, { id: 'demo-fossano-5mwp', name: 'Fossano (CN)', mwp: 5 });
  const logout = await post('', origin, 'logout');
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  isActive = false;
  assert.equal((await get('', cookie)).status, 403);
  assert.equal((await post(valid)).status, 403);
});

test('il profilo cliente accede al solo parco assegnato e alla scheda del turno Performance', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE;
  const dir = release ? path.join(release, 'functions', 'portale-cliente') : prepare().portalDir;
  const handler = (await import(pathToFileURL(path.join(dir, 'index.mjs')).href)).default;
  const token = 'cliente.test.fixture';
  let expired = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/rest/v1/rpc/fossano_accesso'));
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    return expired ? new Response(null, { status: 401 }) : Response.json({ site: 'demo-fossano-5mwp', role: 'client' });
  });
  const get = (url = endpoint, cookie) => handler(new Request(url, { headers: cookie ? { Cookie: cookie } : {} }));
  const post = (body, incoming = origin) => handler(new Request(endpoint, {
    method: 'POST', headers: { Origin: incoming, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body),
  }));

  assert.equal((await get()).status, 401);
  assert.equal((await get(endpoint + '?live=1')).status, 401);
  assert.equal((await post({ action: 'login', code: 'codice-di-test' })).status, 400);
  assert.equal((await post({ action: 'login-account' }, 'https://altra-origine.invalid')).status, 403);
  const session = await post({ action: 'login-account' });
  assert.equal(session.status, 200);
  const header = session.headers.get('set-cookie');
  assert.match(header, /HttpOnly; SameSite=Strict; Max-Age=3600/);
  assert.match(header, /Path=\/; Secure/);
  const cookie = header.split(';')[0];
  assert.equal((await get(endpoint + '?site=altro-parco', cookie)).status, 404);
  assert.equal((await get(endpoint + '?site_id=altro-parco', cookie)).status, 404);
  assert.equal((await get(endpoint + '?live=1&site=altro-parco', cookie)).status, 404);
  assert.equal((await get(endpoint, '__Host-solar-oak-portale=vecchio.codice')).status, 401);
  assert.equal((await get(endpoint + '?at=99999', cookie)).status, 400);

  const dataset = buildDataset();
  const expected = snapshot(dataset, dataset.to);
  const response = await get(endpoint, cookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const result = await response.json();
  assert.equal(result.site.id, 'demo-fossano-5mwp');
  assert.equal(result.site.mwp, 5);
  assert.equal(result.source, 'simulazione');
  assert.equal(result.scenario, dataset.scenario);
  assert.equal(result.production.mwh, expected.totals.exported / 1000);
  assert.equal(result.intervention.id, 'CL-01');
  assert.equal(result.intervention.status, 'Completata');
  assert.equal(result.intervention.rows, 16);
  assert.equal(result.recovery.kwh, expected.recovered);
  assert.equal(result.recovery.gainPp, expected.gain * 100);
  assert.equal(result.recovery.minutes, 30);
  assert.equal(result.recovery.control, 4);
  assert.deepEqual(Object.keys(result).sort(), ['intervention','period','production','recovery','scenario','site','source','turn']);
  assert.ok(result.production.series.every(row => Object.keys(row).join(',') === 'at,mw'));

  const at = dataset.evidence.verifiedAt - dataset.step;
  const partial = await (await get(endpoint + '?at=' + at + '&turn=collaudo-4', cookie)).json();
  assert.equal(partial.period.at, at);
  assert.equal(partial.turn, 'collaudo-4');
  assert.equal(partial.intervention.status, 'Completata');
  assert.equal(partial.recovery.kwh, null);
  assert.equal(partial.recovery.status, 'In verifica');
  assert.equal(partial.production.mwh, snapshot(dataset, at).totals.exported / 1000);

  const live = await get(endpoint + '?live=1&scenario=' + dataset.scenario, cookie);
  assert.equal(live.status, 200);
  const timeline = await live.json();
  assert.deepEqual(Object.keys(timeline).sort(), ['period','production','scenario','site','source','stages']);
  assert.ok(timeline.production.every(point => point.length === 2));
  const checkpoints = [dataset.from, ...dataset.statuses.map(item => item.at), at, dataset.to];
  for (const position of checkpoints) {
    const current = customerSnapshot(timeline, { at: position, turn: 'collaudo-7' });
    const staticView = await (await get(endpoint + '?at=' + position + '&turn=collaudo-7', cookie)).json();
    assert.equal(current.turn, 'collaudo-7');
    assert.deepEqual(current.intervention, staticView.intervention);
    assert.deepEqual(current.recovery, staticView.recovery);
    assert.equal(current.production.mwh.toFixed(3), staticView.production.mwh.toFixed(3));
    assert.deepEqual(current.production.series, staticView.production.series);
  }

  const logout = await post({ action: 'logout' });
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  expired = true;
  assert.equal((await get(endpoint, cookie)).status, 401);
});
