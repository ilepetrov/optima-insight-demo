const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { privateCi } = require('./percorsi.cjs');
const { prepare } = require('./prepara_netlify_performance.cjs');

test('la Cabina pilota verifica il ruolo a ogni richiesta e la demo espone solo il modello', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const cabina = (await import(pathToFileURL(path.join(release, 'functions/cabina-anno/index.mjs')).href)).default;
  const base = 'https://solar-oak.test/.netlify/functions/cabina-anno?giorno=2023-02-01&ticket=RESA-06';
  const request = (pilot, token) => new Request(base + (pilot ? '&pilota=1' : ''), {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
  const site = 'demo-fossano-5mwp';
  let active = true;
  const remote = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/rest/v1/rpc/fossano_accesso'));
    assert.deepEqual(JSON.parse(options.body), { p_site: site });
    const role = options.headers.Authorization.split(' ')[1].split('.')[0];
    return Response.json(active ? { site, role } : null);
  });
  const demo = await cabina(request(false));
  assert.equal(demo.status, 200);
  const publicView = await demo.json();
  assert.equal(publicView.access, undefined);
  assert.ok(publicView.jobs.some(job => job.mission === 'CL-06'));
  assert.equal((await cabina(request(true))).status, 401);
  assert.equal(remote.mock.calls.length, 0);
  assert.equal((await cabina(request(true, 'client.test.token'))).status, 403);
  assert.equal((await cabina(request(true, 'analyst.test.token'))).status, 403);
  const allowed = await cabina(request(true, 'operator.test.token'));
  assert.equal(allowed.status, 200);
  const { access, ...model } = await allowed.json();
  assert.deepEqual(access, { role: 'operator', site });
  assert.deepEqual(model.jobs, publicView.jobs);
  const history = (query, token, method = 'GET') => cabina(new Request('https://solar-oak.test/.netlify/functions/cabina-anno?periodo=1&' + query, {
    method, headers: token ? { Authorization: 'Bearer ' + token } : {},
  }));
  assert.equal((await history('mese=2023-01')).status, 401);
  assert.equal((await history('mese=2023-01', 'client.test.token')).status, 403);
  assert.equal((await history('mese=2023-13', 'operator.test.token')).status, 400);
  assert.equal((await history('mese=2023-01', 'operator.test.token', 'POST')).status, 405);
  const january = await history('mese=2023-01', 'operator.test.token');
  assert.equal(january.status, 200);
  assert.equal(january.headers.get('cache-control'), 'no-store');
  assert.equal((await january.json()).days.length, 31);
  active = false;
  assert.equal((await cabina(request(true, 'operator.test.token'))).status, 403);
});

test('lo storico di febbraio coincide nelle tre piattaforme e il Portale espone solo i dati cliente', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const routes = ['cabina-anno', 'performance-turno', 'portale-cliente'];
  const [cabina, performance, portale] = await Promise.all(routes.map(async name =>
    (await import(pathToFileURL(path.join(release, 'functions', name, 'index.mjs')).href)).default));
  const site = 'demo-fossano-5mwp';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/rest/v1/rpc/fossano_accesso'));
    assert.deepEqual(JSON.parse(options.body), { p_site: site });
    const role = options.headers.Authorization.split(' ')[1].split('.')[0];
    return Response.json(role === 'outside' ? { site: 'altro-parco', role: 'client' } : { site, role });
  });
  const get = (name, role, extra = '', month = '2023-02') => new Request(
    'https://solar-oak.test/.netlify/functions/' + name + '?periodo=1&mese=' + month + extra,
    { headers: !role ? {} : name === 'portale-cliente' ? { Cookie: '__Host-solar-oak-portale=' + role + '.test.token' }
      : { Authorization: 'Bearer ' + role + '.test.token' } });

  assert.equal((await performance(get('performance-turno'))).status, 401);
  assert.equal((await performance(get('performance-turno', 'client'))).status, 403);
  assert.equal((await portale(get('portale-cliente'))).status, 401);
  assert.equal((await portale(get('portale-cliente', 'operator'))).status, 403);
  assert.equal((await portale(get('portale-cliente', 'outside'))).status, 403);
  assert.equal((await portale(get('portale-cliente', 'client', '&site=altro-parco'))).status, 404);
  assert.equal((await portale(get('portale-cliente', 'client', '', '2023-13'))).status, 400);

  const responses = await Promise.all([
    cabina(get('cabina-anno', 'operator')),
    performance(get('performance-turno', 'analyst')),
    portale(get('portale-cliente', 'client')),
  ]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  const [control, analysis, customer] = await Promise.all(responses.map(response => response.json()));
  assert.equal(control.site.id, site);
  assert.equal(control.site.mwp, 5);
  assert.equal(control.origin, 'simulazione');
  assert.equal(control.from, '2023-02-01');
  assert.equal(control.through, '2023-02-28');
  assert.equal(control.days.length, 28);
  assert.deepEqual(analysis, control);
  const customerMetrics = ({ missing, ...data }) => data;
  assert.deepEqual(customer, { ...control, totals: customerMetrics(control.totals), days: control.days.map(customerMetrics) });
});

test('l’invito controlla il permesso prima di usare Auth e assegna la nuova identità al ruolo isolato', async () => {
  const source = readFileSync(path.join(privateCi, 'supabase/functions/fossano-inviti/index.ts'), 'utf8');
  const { handleInvite } = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
  const origin = 'https://solar-oak-cabina.netlify.app';
  const member = '00000000-0000-4000-8000-000000000002';
  const account = '00000000-0000-4000-8000-000000000003';
  const hash = 'a'.repeat(64);
  const calls = [];
  const env = name => ({
    SUPABASE_URL: 'https://auth.test', SUPABASE_ANON_KEY: 'qa-anon', SUPABASE_SERVICE_ROLE_KEY: 'qa-service',
  })[name];
  const fetcher = async (url, options) => {
    const resource = new URL(url).pathname;
    calls.push(resource);
    if (resource === '/rest/v1/rpc/fossano_utenti') {
      assert.equal(options.headers.apikey, 'qa-anon');
      assert.deepEqual(JSON.parse(options.body), { p_action: 'invite', p_member: member });
      if (options.headers.Authorization === 'Bearer denied.test.token') return Response.json({ code: '42501' }, { status: 403 });
      return Response.json({ type: 'invite', email: 'cliente@example.test' });
    }
    assert.equal(options.headers.Authorization, 'Bearer qa-service');
    if (resource === '/auth/v1/admin/generate_link') {
      assert.deepEqual(JSON.parse(options.body), { type: 'invite', email: 'cliente@example.test' });
      return Response.json({ id: account, role: 'authenticated', hashed_token: hash, verification_type: 'invite' });
    }
    assert.equal(resource, '/auth/v1/admin/users/' + account);
    assert.equal(options.method, 'PUT');
    assert.deepEqual(JSON.parse(options.body), { role: 'solar_oak_fossano' });
    return Response.json({ role: 'solar_oak_fossano' });
  };
  const send = (token, sender = origin, target = member) => handleInvite(new Request('https://auth.test/functions/v1/fossano-inviti', {
    method: 'POST', headers: { Origin: sender, Authorization: token ? 'Bearer ' + token : '' },
    body: JSON.stringify({ member: target }),
  }), env, fetcher);

  assert.equal((await send('ok.test.token', 'https://elsewhere.test')).status, 403);
  assert.equal((await send()).status, 401);
  assert.equal((await send('ok.test.token', origin, 'invalid')).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await send('denied.test.token')).status, 403);
  assert.deepEqual(calls, ['/rest/v1/rpc/fossano_utenti']);
  const invited = await send('ok.test.token');
  assert.equal(invited.status, 200);
  assert.equal(invited.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await invited.json(), { link: origin + '/attiva-accesso#token_hash=' + hash + '&type=invite' });
  assert.deepEqual(calls.slice(1), ['/rest/v1/rpc/fossano_utenti', '/auth/v1/admin/generate_link', '/auth/v1/admin/users/' + account]);
});
