const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { privateCi } = require('./percorsi.cjs');
const { prepare, ticketCatalogSql } = require('./prepara_netlify_performance.cjs');
const { buildYear } = require('./motore_anno_fossano.cjs');

test('il catalogo dei ticket deriva dallo stesso anno e dalla stessa origine del simulatore', () => {
  const year = buildYear(require('../fossano-meteo-2023.json'));
  const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);
  const migrations = path.join(privateCi, 'supabase/migrations');
  const file = fs.readdirSync(migrations).find(name => /_fossano_tracker_catalogo\.sql$/.test(name));
  const sql = fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const catalog = ticketCatalogSql(year, epoch);
  assert.ok(sql.endsWith(catalog.trimEnd()));
  // ogni riga porta l'edizione dell'anno; i ticket di manutenzione entrano senza missione
  const rows = catalog.split('\n').filter(line => line.startsWith('  ('));
  assert.equal(rows.length, year.jobs.length + year.faults.length + year.maintenance.tickets.length);
  assert.ok(rows.every(line => line.startsWith("  ('" + year.site.id + "', '" + year.version + "', ")));
  assert.match(catalog, /'TRK-001', null, /);
  assert.match(catalog, /'SFA-001', null, /);
});

test('Cabina, Performance e Portale leggono la stessa presa in carico con proiezioni per ruolo', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const load = async name => (await import(pathToFileURL(path.join(release, 'functions', name, 'index.mjs')).href)).default;
  const [cabina, performance, portal] = await Promise.all(['cabina-anno', 'performance-turno', 'portale-cliente'].map(load));
  const app = 'https://ticket-fossano.test';
  const route = name => app + '/.netlify/functions/' + name;
  const site = 'demo-fossano-5mwp';
  const staff = 'Bearer operator.test.token', client = 'Bearer client.test.token';
  const id = 'RESA-06', publicId = 'CL-06';
  const stamp = '2026-11-29T10:00:00Z';
  const note = 'Nota interna di collaudo';
  const body = { ticket: id, mission: publicId, owner: 'Operatore QA', mine: true, updatedAt: stamp,
    nextAction: 'Controllare la curva', history: [{ kind: 'note', note }] };
  const staffProjection = { [id]: { claimed: true, owner: body.owner, updatedAt: stamp } };
  const trk = 'TRK-001';
  const claims = new Set();
  const requestId = '00000000-0000-4000-8000-000000000001';
  const outbound = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const action = url.split('/').at(-1);
    const params = JSON.parse(options.body);
    const token = options.headers.Authorization;
    if (action === 'fossano_accesso') return Response.json({ site, role: token === client ? 'client' : 'operator' });
    if (action === 'fossano_ticket_operazioni') {
      if (token !== staff) return Response.json({ code: '42501', message: 'Accesso riservato agli operatori.' }, { status: 403 });
      assert.ok([id, trk].includes(params.p_ticket));
      if (params.p_action === 'claim') claims.add(params.p_ticket);
      if (params.p_action === 'note') {
        assert.equal(params.p_note, note);
        assert.equal(params.p_request, requestId);
      }
      return Response.json(params.p_ticket === id ? body : { ...body, ticket: trk, mission: null });
    }
    assert.equal(action, 'fossano_ticket_stati');
    if (params.p_view === 'cliente') {
      assert.equal(token, client);
      assert.ok(params.p_refs.includes(publicId));
      assert.ok(!params.p_refs.some(ref => ref === id || /^(TRK|SFA)-/.test(ref)));
      return Response.json(claims.has(id) ? { [publicId]: { claimed: true } } : {});
    }
    assert.ok(params.p_refs.includes(id));
    // si risponde solo per i ticket chiesti: un ticket non chiesto non ha stato
    return Response.json(Object.fromEntries(params.p_refs.filter(ref => claims.has(ref))
      .map(ref => [ref, { claimed: true, owner: body.owner, updatedAt: stamp }])));
  });
  const work = route('cabina-anno') + '?gestione=1&ticket=' + id;
  const day = '&giorno=2023-02-01&ticket=';
  const post = (token, change, origin = app, url = work) => new Request(url, {
    method: 'POST', headers: { Authorization: token, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(change),
  });
  const get = (url, token) => new Request(url, { headers: token ? { Authorization: token } : {} });

  assert.equal((await cabina(get(work))).status, 401);
  assert.equal((await cabina(post(staff, { action: 'claim' }, 'https://other.test'))).status, 403);
  assert.equal(outbound.mock.calls.length, 0);
  assert.equal((await cabina(post(client, { action: 'claim' }))).status, 403);
  assert.equal((await cabina(post(staff, { action: 'read' }))).status, 400);
  assert.equal((await cabina(post(staff, { action: 'claim' }))).status, 200);
  const save = await cabina(post(staff, { action: 'note', note, next: body.nextAction, requestId }));
  assert.equal(save.status, 200);
  assert.deepEqual(await save.json(), body);
  assert.deepEqual(await (await cabina(get(work, staff))).json(), body);

  const publicView = await (await cabina(get(route('cabina-anno') + '?anno=1' + day + id))).json();
  const staffView = await (await cabina(get(route('cabina-anno') + '?pilota=1' + day + id, staff))).json();
  const performanceView = await (await performance(get(route('performance-turno') + '?anno=1' + day + id, staff))).json();
  const customer = await (await portal(new Request(route('portale-cliente') + '?anno=1' + day + publicId, {
    headers: { Cookie: '__Host-solar-oak-portale=client.test.token' },
  }))).json();
  assert.equal(publicView.work, undefined);
  assert.deepEqual(staffView.work, staffProjection);
  assert.deepEqual(performanceView.work, staffView.work);
  assert.deepEqual(customer.work, { [publicId]: { claimed: true } });
  assert.ok(!JSON.stringify(customer).includes(body.owner));
  assert.ok(!JSON.stringify(customer).includes(note));

  // I ticket della manutenzione (TRK, SFA) entrano negli stati di Cabina pilota e Performance: preso in carico,
  // TRK-001 non resta «Da prendere in carico» nel triage. Il cliente non li chiede.
  const august = '&giorno=2023-08-23&ora=12:00&ticket=';
  const pilot = () => cabina(get(route('cabina-anno') + '?pilota=1' + august + id, staff)).then(response => response.json());
  const open = await pilot();
  assert.ok(open.maintenance.ticket.some(item => item.id === trk && item.chiuso_il === null));
  assert.equal(open.work[trk], undefined);
  assert.equal((await cabina(post(staff, { action: 'claim' }, app, route('cabina-anno') + '?gestione=1&ticket=' + trk))).status, 200);
  const taken = await pilot();
  assert.deepEqual(taken.work[trk], { claimed: true, owner: body.owner, updatedAt: stamp });
  assert.deepEqual((await (await performance(get(route('performance-turno') + '?anno=1' + august + id, staff))).json()).work, taken.work);
  const customerAugust = await (await portal(new Request(route('portale-cliente') + '?anno=1' + august + publicId, {
    headers: { Cookie: '__Host-solar-oak-portale=client.test.token' },
  }))).json();
  assert.deepEqual(customerAugust.work, { [publicId]: { claimed: true } });
});
