const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { privateCi } = require('./percorsi.cjs');
const { prepare } = require('./prepara_netlify_performance.cjs');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { interventionSlots, interventionSlotsSql } = require('./finestre_fossano.cjs');
const { speed } = require('../netlify/lib/anno-fossano.cjs');

test('le finestre in database coprono le pulizie del calendario annuale pubblicato', () => {
  const year = buildYear(require('../fossano-meteo-2023.json'));
  const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);
  const migrations = path.join(privateCi, 'supabase/migrations');
  const file = fs.readdirSync(migrations).find(name => /_fossano_tracker_finestre\.sql$/.test(name));
  const sql = fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const slotsSql = interventionSlotsSql(year, epoch);
  assert.ok(sql.endsWith(slotsSql.trimEnd()));
  // le finestre appartengono all'edizione dell'anno, come il catalogo a cui puntano
  assert.ok(slotsSql.startsWith('insert into solar_oak_pilot.intervention_slot (site_id, edition, ticket_id, '));
  assert.ok(slotsSql.includes("\nselect '" + year.site.id + "', '" + year.version + "', ticket, "));

  const windows = Map.groupBy(interventionSlots(year, epoch), slot => slot.ticket);
  assert.equal(windows.size, year.jobs.length);
  for (const job of year.jobs) {
    const options = windows.get(job.id);
    assert.equal(options.length, 3);
    const firstWork = job.stages.find(stage => stage.status === 'In esecuzione')?.at ?? year.end;
    for (const [index, slot] of options.entries()) {
      assert.equal(slot.closes - slot.opens, job.treatedRows / 2 * year.quarter);
      assert.ok(slot.acceptUntil <= epoch + (firstWork - year.start) / speed);
      assert.ok(slot.acceptUntil > epoch + (job.at - year.start) / speed);
      if (index) assert.ok(slot.opens >= options[index - 1].closes);
    }
  }
});

test('la Cabina inoltra le decisioni del responsabile e mantiene l’agenda privata', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE || prepare().release;
  const { default: cabina } = await import(pathToFileURL(path.join(release, 'functions/cabina-anno/index.mjs')).href);
  const origin = 'https://cabina-fossano.test';
  const route = origin + '/.netlify/functions/cabina-anno';
  const plan = route + '?piano=1&ticket=RESA-06';
  const staff = 'Bearer operator.test.token', client = 'Bearer client.test.token';
  const selected = { ticket: 'RESA-06', mission: 'CL-06', revision: 7, slotId: 32, reason: 'Finestra disponibile' };
  const site = 'demo-fossano-5mwp';
  const change = { action: 'reschedule', revision: 6, slotId: 32, reason: selected.reason, requestId: '00000000-0000-4000-8000-000000000007' };
  const outbound = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const action = url.split('/').at(-1), params = JSON.parse(opts.body);
    if (action === 'fossano_accesso') return Response.json({ site, role: 'operator' });
    if (action === 'fossano_ticket_stati') return Response.json({});
    assert.equal(action, 'fossano_pianificazione');
    if (opts.headers.Authorization === client) return Response.json({ code: '42501', message: 'Accesso riservato.' }, { status: 403 });
    if (params.p_action === 'agenda') return Response.json({ orders: [selected] });
    if (params.p_action === 'reschedule') {
      assert.deepEqual(params, { p_ticket: selected.ticket, p_action: 'reschedule', p_slot: selected.slotId,
        p_reason: selected.reason, p_request: change.requestId, p_revision: change.revision });
    }
    return Response.json({ ticket: selected.ticket, current: selected });
  });
  const read = (url, token) => cabina(new Request(url, { headers: token ? { Authorization: token } : {} }));
  const post = (body, from = origin) => cabina(new Request(plan, {
    method: 'POST', headers: { Authorization: staff, Origin: from }, body: JSON.stringify(body),
  }));

  assert.equal((await read(plan)).status, 401);
  assert.equal((await post(change, 'https://altro.test')).status, 403);
  assert.equal((await post({ ...change, reason: ' ' })).status, 400);
  assert.equal(outbound.mock.calls.length, 0);
  assert.equal((await read(plan, client)).status, 403);
  const saved = await post(change);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).current, selected);
  assert.deepEqual((await (await read(route + '?piano=1', staff)).json()).orders, [selected]);
  assert.deepEqual((await (await read(route + '?pilota=1&giorno=2023-02-01', staff)).json()).agenda, [selected]);
  assert.equal((await (await read(route + '?giorno=2023-02-01')).json()).agenda, undefined);
});
