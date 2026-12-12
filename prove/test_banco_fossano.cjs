const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { buildComparison, seedSql } = require('./banco_fossano.cjs');
const { privateCi } = require('./percorsi.cjs');
const { prepare } = require('./prepara_netlify_performance.cjs');

const comparison = buildComparison();

test('il confronto di Fossano è riproducibile e mantiene distinti periodo comune e verifica del ticket', () => {
  const directory = path.join(privateCi, 'supabase/migrations');
  const migration = fs.readdirSync(directory).find(name => name.endsWith('_fossano_tracker_banco.sql'));
  assert.ok(fs.readFileSync(path.join(directory, migration), 'utf8').trimEnd().endsWith(seedSql(comparison).trimEnd()));
  assert.deepEqual(comparison, buildComparison());
  const [early, delayed] = comparison.variants;
  assert.equal(comparison.origin, 'simulazione');
  assert.equal(comparison.mission, 'CL-06');
  assert.equal(early.startsAt, comparison.from);
  assert.equal(delayed.startsAt - early.startsAt, 48 * 3600000);
  // sole PVGIS a tracker (9d930f4): prima 183756 e [2530, 2728]
  assert.equal(early.exportedWh - delayed.exportedWh, 206898);
  assert.deepEqual([early.robotMinutes, delayed.robotMinutes], [240, 240]);
  assert.deepEqual([early.proof.recoveryWh, delayed.proof.recoveryWh], [2422, 2624]);
  assert.ok(comparison.variants.every(variant => variant.proof.verifiedAt < comparison.until
    && variant.proof.minutes === 30 && variant.rows === 16 && variant.proof.outcome === 'confermato'));
});

test('la Cabina archivia solo versione e ipotesi di costo nel banco riservato', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const { default: handler } = await import(pathToFileURL(path.join(release, 'functions/cabina-anno/index.mjs')).href);
  const origin = 'https://banco-fossano.test';
  const base = origin + '/.netlify/functions/cabina-anno?banco=1';
  const staff = 'Bearer operator.test.token';
  let saved;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/fossano_banco_prove'));
    if (options.headers.Authorization !== staff) {
      return Response.json({ code: '42501', message: 'Accesso riservato.' }, { status: 403 });
    }
    const params = JSON.parse(options.body);
    if (params.p_action === 'save') saved = params;
    if (params.p_action === 'read') assert.equal(params.p_trial, 8);
    return Response.json({ model: comparison, history: [] });
  });
  const get = (query, auth = staff) => handler(new Request(base + query, { headers: auth ? { Authorization: auth } : {} }));
  const post = (data, from = origin) => handler(new Request(base, {
    method: 'POST', headers: { Origin: from, Authorization: staff, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  }));
  assert.equal((await get('', null)).status, 401);
  assert.equal((await get('&prova=0')).status, 400);
  assert.equal((await get('&prima=1.5')).status, 400);
  const draft = { version: comparison.version, rateCents: 0, requestId: '00000000-0000-4000-8000-000000000008' };
  assert.equal((await post(draft, 'https://altro.test')).status, 403);
  assert.equal((await post({ ...draft, rateCents: -1 })).status, 400);
  assert.equal((await post({ ...draft, rateCents: 1000000 })).status, 400);
  assert.equal(fetch.mock.calls.length, 0);
  assert.equal((await get('', 'Bearer client.test.token')).status, 403);
  const opened = await get('&prova=8');
  assert.equal(opened.status, 200);
  assert.match(opened.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual((await opened.json()).model, comparison);
  assert.equal((await post({ ...draft, variants: [], exportedWh: 3 })).status, 200);
  assert.deepEqual(saved, { p_action: 'save', p_version: comparison.version, p_rate: 0, p_request: draft.requestId });
  assert.equal((await post({ ...draft, rateCents: null })).status, 200);
  assert.equal(saved.p_rate, null);
});
