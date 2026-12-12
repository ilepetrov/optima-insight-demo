const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { sunAt, trackerAngle, TRACKER } = require('../netlify/lib/fossano-tracker.js');

const year = buildYear(meteo);
const plain = buildYear(meteo, 365, { maintenanceEvents: false });
const { maintenance } = year;
const rome = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const quarters = run => run.days.flatMap(day => day.samples.map((sample, i) => ({ at: day.start + i * run.quarter, sample })));
const yearQuarters = quarters(year);
const plainQuarters = quarters(plain);
const stuck = maintenance.stuck[0];
const hail = maintenance.hail[0];
const during = (at, from, to) => at >= from && at < to;

test('la fila F031 si ferma il 22 agosto alle 09:00 e TRK-001 resta aperto fino al 24', () => {
  assert.deepEqual(maintenance.rows.length, 100);
  assert.deepEqual(maintenance.rows.find(row => row.id === 'F031'), { id: 'F031', sector: 1 });
  assert.equal(maintenance.tracker, TRACKER);
  assert.equal(year.weather.events, 'Fila ferma e grandine simulate: eventi inventati per la prova, non misurati');
  assert.equal(stuck.id, 'TRK-001');
  assert.equal(stuck.row, 'F031');
  assert.equal(stuck.sector, 1);
  assert.equal(rome.format(stuck.from), '2023-08-22 09:00');
  assert.equal(rome.format(stuck.to), '2023-08-24 11:00');
  const sun = sunAt(stuck.from);
  assert.equal(stuck.angle, Math.round(trackerAngle(sun.elevation, sun.azimuth, TRACKER) * 10) / 10);

  const ticket = maintenance.tickets.find(item => item.id === 'TRK-001');
  assert.equal(ticket.kind, 'inclinazione');
  assert.equal(ticket.point, 'Fila F031');
  assert.equal(ticket.sector, 1);
  assert.equal(ticket.mission, null);
  assert.equal(rome.format(ticket.at).slice(0, 10), '2023-08-22');
  assert.equal(rome.format(ticket.closedAt).slice(0, 10), '2023-08-24');
  assert.ok(ticket.at > stuck.from && ticket.closedAt >= stuck.to);
  const opened = sunAt(ticket.at);
  const expected = trackerAngle(opened.elevation, opened.azimuth, TRACKER);
  assert.ok(opened.elevation >= TRACKER.minElevation);
  assert.ok(Math.abs(stuck.angle - expected) > TRACKER.tolerance);
  // il quarto d'ora prima dell'apertura era ancora dentro la tolleranza (o senza misura)
  const before = sunAt(ticket.at - year.quarter);
  assert.ok(before.elevation < TRACKER.minElevation
    || Math.abs(stuck.angle - trackerAngle(before.elevation, before.azimuth, TRACKER)) <= TRACKER.tolerance);
  assert.deepEqual(ticket.reading, { reason: 'scostamento_angolare', at: ticket.at, value: stuck.angle, reference: expected,
    threshold: TRACKER.tolerance, evidence: null, image: null });
});

test('con la fila ferma e il sole alto perde il settore B, nella voce degli inseguitori e non in quella dello sporco', () => {
  const high = yearQuarters.map((row, i) => ({ ...row, plain: plainQuarters[i].sample }))
    .filter(({ at }) => during(at, stuck.from, stuck.to) && sunAt(at).elevation >= 30);
  assert.ok(high.length >= 60, 'servono i quarti d’ora di sole alto dei tre giorni');
  for (const { at, sample, plain: before } of high) {
    assert.ok(sample.losses[4] > 0, rome.format(at));
    assert.ok(sample.inverters[1] < before.inverters[1], rome.format(at));
    assert.equal(sample.losses[0], before.losses[0], rome.format(at));
    assert.deepEqual(sample.inverters.filter((_, i) => i !== 1), before.inverters.filter((_, i) => i !== 1));
  }
});

test('la grandine cade il giorno di agosto più piovoso, con le file in protezione dall’avviso', () => {
  const august = meteo.precipitation.map((mm, i) => [rome.format(year.start + i * 86400000 + 12 * 3600000).slice(0, 10), mm])
    .filter(([date]) => date.slice(5, 7) === '08');
  const wettest = august.reduce((best, day) => day[1] > best[1] ? day : best);
  assert.deepEqual(wettest, ['2023-08-28', 39.47]);
  assert.equal(maintenance.hail.length, 1);
  assert.equal(hail.id, 'GRA-001');
  assert.deepEqual([hail.warnedAt, hail.stowFrom, hail.stowTo, hail.hailFrom, hail.hailTo].map(at => rome.format(at)),
    ['2023-08-28 15:30', '2023-08-28 15:30', '2023-08-28 17:45', '2023-08-28 16:00', '2023-08-28 17:30']);
  assert.ok(!maintenance.tickets.some(ticket => ticket.id.startsWith('GRA')));

  const stow = yearQuarters.filter(({ at }) => during(at, hail.stowFrom, hail.stowTo));
  assert.equal(stow.length, 9);
  assert.ok(stow.every(({ sample }) => sample.losses[4] >= 0));
  // verso le 17:30 il sole è a ovest e l'angolo atteso arriva a 60°, lo stesso della protezione: lì non si perde niente.
  // Si perde in ogni quarto d'ora in cui la protezione sposta le file dall'atteso più della tolleranza.
  const away = stow.filter(({ at }) => {
    const sun = sunAt(at);
    return Math.abs(TRACKER.stow - trackerAngle(sun.elevation, sun.azimuth, TRACKER)) > TRACKER.tolerance;
  });
  assert.ok(away.length >= 6, 'la protezione deve spostare le file per buona parte della grandine');
  for (const { at, sample } of away) assert.ok(sample.losses[4] > 0, rome.format(at));
  const outside = yearQuarters.filter(({ at }) => !during(at, stuck.from, stuck.to) && !during(at, hail.stowFrom, hail.stowTo));
  assert.equal(outside.length + stow.length + yearQuarters.filter(({ at }) => during(at, stuck.from, stuck.to)).length, 35040);
  assert.ok(outside.every(({ sample }) => sample.losses[4] === 0));
  assert.equal(year.totals.losses.length, 5);
  assert.ok(year.totals.losses[4] > 0);
});

test('l’erba cresce in estate, si taglia la notte stessa e il ticket si chiude la mattina dopo', () => {
  const { zones, mornings, mowings } = maintenance.grass;
  assert.equal(year.weather.grass, 'Crescita dell’erba simulata, non misurata');
  assert.deepEqual(zones.map(zone => zone.label), ['Settore A · sotto i pannelli', 'Settore B · sotto i pannelli',
    'Settore C · sotto i pannelli', 'Settore D · sotto i pannelli', 'Settore E · sotto i pannelli', 'Perimetro']);
  assert.deepEqual(zones.map(zone => zone.sector), [0, 1, 2, 3, 4, null]);
  assert.deepEqual(mornings.map(row => row.date), year.days.map(day => day.date));
  assert.ok(mornings.every(row => row.heights.length === 6));
  assert.ok(mornings.filter(row => row.date < '2023-03-01').every(row => row.heights.every(height => height === 8)));

  const sfa = maintenance.tickets.filter(ticket => ticket.kind === 'sfalcio');
  assert.deepEqual(sfa.map(ticket => ticket.id), sfa.map((_, i) => 'SFA-' + String(i + 1).padStart(3, '0')));
  assert.deepEqual(sfa.map(ticket => ticket.id), mowings.map(mowing => mowing.id));
  const month = ticket => rome.format(ticket.at).slice(5, 7);
  assert.ok(sfa.some(ticket => ['07', '08'].includes(month(ticket))));
  assert.ok(!sfa.some(ticket => ['12', '01', '02'].includes(month(ticket))));
  for (const [i, ticket] of sfa.entries()) {
    const mowing = mowings[i];
    const zone = zones.find(item => item.id === mowing.zone);
    const date = rome.format(ticket.at).slice(0, 10);
    assert.equal(rome.format(ticket.at).slice(11), '08:00');
    assert.equal(rome.format(mowing.mownAt), date + ' 23:00');
    assert.equal(rome.format(ticket.closedAt).slice(11), '08:00');
    assert.equal(ticket.closedAt, mowing.closedAt);
    assert.ok(ticket.reading.value > 25 && ticket.reading.value === mowing.height);
    assert.deepEqual([ticket.point, ticket.zone, ticket.sector], [zone.label, zone.zone, zone.sector]);
    assert.deepEqual(ticket.reading, { reason: 'altezza_vegetazione', at: ticket.at, value: mowing.height, reference: null,
      threshold: 25, evidence: 'SIM-CAM-' + zone.id + '-' + date, image: 'erba-alta.svg' });
    const zoneIndex = zones.indexOf(zone);
    const next = mornings.find(row => row.date === rome.format(ticket.closedAt).slice(0, 10));
    assert.ok(next.heights[zoneIndex] > 6 && next.heights[zoneIndex] <= 6 + 1.2);
  }
});

test('ogni ticket si chiude dopo l’apertura e i nomi non si ripetono', () => {
  assert.ok(maintenance.tickets.length > 1);
  assert.ok(maintenance.tickets.every(ticket => ticket.closedAt === null || ticket.closedAt > ticket.at));
  const ids = [...year.jobs, ...year.faults, ...maintenance.tickets].map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
});

// Impronta dell'anno nel formato del motore prima del compito 6 (commit 2ba7f52): tutto tranne version,
// maintenance e weather.grass, con losses alle prime 4 voci. Calcolata con quel motore e scritta qui a mano.
const fingerprint = run => createHash('sha256').update(JSON.stringify(
  { ...run, version: undefined, maintenance: undefined, weather: { solar: run.weather.solar, rain: run.weather.rain } },
  (key, value) => key === 'losses' ? value.slice(0, 4) : value)).digest('hex');

test('senza eventi l’anno è quello di prima, e la quinta voce resta a zero', () => {
  assert.equal(year.version, 'fossano-anno-2023-tracker-v1');
  assert.equal(plain.version, 'fossano-anno-2023-tracker-v1');
  assert.deepEqual([plain.maintenance.stuck, plain.maintenance.hail], [[], []]);
  assert.ok(plainQuarters.every(({ sample }) => sample.losses.length === 5 && sample.losses[4] === 0));
  assert.equal(fingerprint(plain), 'f0ea51d2cfe226dd9d5f2ce0c219c5f0418efd9ea14f42e4918c1691e3db6aa5');
  assert.deepEqual(year.faults, plain.faults);
  assert.deepEqual(year.jobs.map(({ verificationWh, ...job }) => job), plain.jobs.map(({ verificationWh, ...job }) => job));
});

// Compito 7: la vista della Manutenzione calcolata a un istante dell'anno e servita dalle tre funzioni.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { maintenanceView, reading, grassImage } = require('../netlify/lib/manutenzione-fossano.cjs');
const { quarterAt } = require('../netlify/lib/tempo-fossano.js');
const { prepare } = require('./prepara_netlify_performance.cjs');

const dayOf = date => year.days.find(day => day.date === date);
const at = (date, hour) => quarterAt(dayOf(date), year.quarter, hour);
const iso = ms => new Date(ms).toISOString();
const secret = ['rilevazione', 'esito', 'immagine', 'file_ferme'];

test('il 23 agosto alle 12:00 la vista interna vede F031 ferma e TRK-001 aperto con l’angolo fermo', () => {
  const now = at('2023-08-23', '12:00');
  const view = maintenanceView(year, now, { customer: false });
  assert.deepEqual([view.origin, view.configurato, view.fuso], ['simulazione', true, 'Europe/Rome']);
  assert.equal(view.oggi.giorno, '2023-08-23');
  assert.deepEqual(view.file_ferme, ['F031']);
  // 23 agosto: giorno con il settore E senza dati dalle 10:30 alle 11:30, le sue file sono già verificate dal mattino
  assert.deepEqual(view.oggi.inclinazione, { previsti: 100, verificati: 100, fuori_soglia: 1 });
  const { zone, ...vegetazione } = view.oggi.vegetazione;
  assert.deepEqual(vegetazione, { previsti: 6, verificati: 6, fuori_soglia: 1 });
  // l'immagine di ogni zona viene dall'altezza delle 08:00: C è tagliata la notte prima (SFA-031), B è oltre soglia (SFA-032)
  assert.deepEqual(zone.map(item => [item.id, item.nome, item.altezza, item.immagine]), [
    ['A', 'Settore A · sotto i pannelli', 16.3, './icone/erba-media.svg'], ['B', 'Settore B · sotto i pannelli', 25.3, './icone/erba-alta.svg'],
    ['C', 'Settore C · sotto i pannelli', 6.9, './icone/erba-tagliata.svg'], ['D', 'Settore D · sotto i pannelli', 11.2, './icone/erba-bassa.svg'],
    ['E', 'Settore E · sotto i pannelli', 21.2, './icone/erba-media.svg'], ['PER', 'Perimetro', 18.4, './icone/erba-media.svg']]);
  assert.deepEqual(view.ieri, { inclinazione: { previsti: 100, verificati: 100, fuori_soglia: 1 },
    vegetazione: { previsti: 6, verificati: 6, fuori_soglia: 1 } });
  const trk = view.ticket.find(ticket => ticket.id === 'TRK-001');
  assert.deepEqual(trk, { id: 'TRK-001', tipo: 'inclinazione', punto: 'Fila F031', zona: 'moduli',
    aperto_il: iso(maintenance.tickets.find(ticket => ticket.id === 'TRK-001').at), chiuso_il: null,
    rilevazione: { motivo: 'scostamento_angolare', rilevata_il: trk.aperto_il, valore: stuck.angle, riferimento: -54.13,
      soglia: TRACKER.tolerance, evidenza: null, immagine: null } });
  // erba: riferimento null (non c'è), soglia 25, immagine accanto alle icone
  const sfa = view.ticket.find(ticket => ticket.id === 'SFA-032');
  assert.equal(sfa.chiuso_il, null);
  assert.deepEqual([sfa.rilevazione.riferimento, sfa.rilevazione.soglia], [null, 25]);
  assert.match(sfa.rilevazione.immagine, /^\.\/icone\/erba-(bassa|media|alta|tagliata)\.svg$/);
  // chiusi solo negli ultimi 30 giorni simulati: SFA-025 si è chiuso il 24 luglio alle 08:00, oltre i 30 giorni
  assert.deepEqual(view.ticket.map(ticket => ticket.id),
    ['SFA-026', 'SFA-027', 'SFA-028', 'SFA-029', 'SFA-030', 'SFA-031', 'TRK-001', 'SFA-032']);
  assert.equal(view.ticket.find(ticket => ticket.id === 'SFA-031').chiuso_il, iso(at('2023-08-23', '08:00')));
  assert.ok(!view.ticket.some(ticket => Date.parse(ticket.aperto_il) > now));
  assert.deepEqual(view.grandine, []);
});

test('l’immagine dell’erba: un disegno per altezza, tagliata dopo lo sfalcio, mai al cliente', () => {
  assert.deepEqual([8, 14.9, 15, 25, 25.1].map(height => grassImage(height)),
    ['erba-bassa.svg', 'erba-bassa.svg', 'erba-media.svg', 'erba-media.svg', 'erba-alta.svg']);
  assert.deepEqual([6.9, 30].map(height => grassImage(height, true)), ['erba-tagliata.svg', 'erba-tagliata.svg']);
  // la vista e il motore (immagine del ticket SFA) scelgono con le stesse soglie
  const engine = require('./motore_anno_fossano.cjs').grassImage;
  for (let tenths = 0; tenths <= 400; tenths++) {
    for (const mown of [false, true]) assert.equal(grassImage(tenths / 10, mown), engine(tenths / 10, mown), tenths / 10 + ' ' + mown);
  }
  // giorno d'inverno: erba corta in tutte le zone
  const winter = maintenanceView(year, at('2023-02-10', '12:00'), { customer: false }).oggi.vegetazione.zone;
  assert.deepEqual(winter.map(item => [item.altezza, item.immagine]), Array(6).fill([8, './icone/erba-bassa.svg']));
  // il cliente non riceve né le zone né le immagini: si guarda il JSON, non l'oggetto
  const customer = JSON.stringify(maintenanceView(year, at('2023-08-23', '12:00'), { customer: true }));
  for (const key of ['immagine', 'erba-', '"zone"']) assert.ok(!customer.includes(key), key);
});

test('il 23 agosto alle 02:00 nessun quarto d’ora conta e sotto 5° l’angolo atteso manca, non vale 0', () => {
  const day = dayOf('2023-08-23');
  const view = maintenanceView(year, at('2023-08-23', '02:00'), { customer: false });
  assert.deepEqual(view.oggi.inclinazione, { previsti: 100, verificati: 0, fuori_soglia: 0 });
  const { zone, ...vegetazione } = view.oggi.vegetazione;
  assert.deepEqual(vegetazione, { previsti: 6, verificati: 0, fuori_soglia: 0 });
  // prima della misura delle 08:00 nessuna zona ha altezza né immagine: null, mai un'immagine di ripiego
  assert.equal(zone.length, 6);
  assert.ok(zone.every(item => item.altezza === null && item.immagine === null));
  assert.deepEqual(view.file_ferme, ['F031']);
  let low = 0;
  day.samples.forEach((sample, i) => {
    const when = day.start + i * year.quarter;
    if (sunAt(when).elevation >= TRACKER.minElevation) return;
    low++;
    for (const row of maintenance.rows) assert.deepEqual(reading(year, row, when, sample), { expected: null, value: null }, rome.format(when));
  });
  assert.ok(low >= 30, 'servono i quarti d’ora di notte');
});

test('nel settore senza dati la misura manca: la fila non è verificata e non è fuori soglia', () => {
  const day = dayOf('2023-08-23');
  const blind = { ...year, days: year.days.map(item => item !== day ? item
    : { ...item, samples: item.samples.map(sample => ({ ...sample, missing: 1 })) }) };
  const view = maintenanceView(blind, day.end - 1, { customer: false });
  assert.deepEqual(view.oggi.inclinazione, { previsti: 100, verificati: 80, fuori_soglia: 0 });
  const noon = at('2023-08-23', '12:00');
  const f031 = maintenance.rows.find(row => row.id === 'F031');
  const sample = day.samples[(noon - day.start) / year.quarter];
  assert.equal(reading(blind, f031, noon, { ...sample, missing: 1 }).value, null);
  assert.equal(reading(year, f031, noon, { ...sample, missing: -1 }).value, stuck.angle);
});

test('il 26 marzo e il 29 ottobre si contano tutti i 92 e 100 quarti d’ora', () => {
  for (const [date, length] of [['2023-03-26', 92], ['2023-10-29', 100]]) {
    const day = dayOf(date);
    assert.equal(day.samples.length, length);
    let before = 0;
    for (let i = 0; i < length; i++) {
      const view = maintenanceView(year, day.start + i * year.quarter, { customer: false });
      assert.equal(view.oggi.giorno, date);
      assert.ok(view.oggi.inclinazione.verificati >= before, date + ' ' + i);
      before = view.oggi.inclinazione.verificati;
    }
    assert.deepEqual(maintenanceView(year, day.end - 1, { customer: false }).oggi.inclinazione,
      { previsti: 100, verificati: 100, fuori_soglia: 0 });
    assert.equal(maintenanceView(year, day.end, { customer: false }).oggi.giorno, year.days[year.days.indexOf(day) + 1].date);
  }
});

test('a fine anno la vista esce sull’ultimo giorno, e il primo giorno non ha un ieri', () => {
  const view = maintenanceView(year, year.end, { customer: false });
  assert.equal(view.oggi.giorno, '2023-12-31');
  assert.deepEqual(view.oggi.inclinazione, { previsti: 100, verificati: 100, fuori_soglia: 0 });
  assert.notEqual(view.ieri, null);
  assert.equal(maintenanceView(year, year.start, { customer: false }).ieri, null);
});

test('la grandine del 28 agosto alle 16:00 è in corso: la fine non si conosce ancora', () => {
  const now = at('2023-08-28', '16:00');
  const view = maintenanceView(year, now, { customer: false });
  assert.deepEqual(view.grandine, [{ id: 'GRA-001', avviso_il: iso(hail.warnedAt), protezione_dal: iso(hail.stowFrom),
    protezione_al: null, grandine_dal: iso(hail.hailFrom), grandine_al: null }]);
  // R21: in protezione il riferimento è l'angolo comandato dalla piattaforma; le 100 file a 60° sono in regola
  assert.deepEqual(view.oggi.inclinazione, { previsti: 100, verificati: 100, fuori_soglia: 0 });
  assert.deepEqual(view.file_ferme, []);
  const day = dayOf('2023-08-28');
  const sample = day.samples[(now - day.start) / year.quarter];
  const sun = sunAt(now);
  assert.ok(Math.abs(TRACKER.stow - trackerAngle(sun.elevation, sun.azimuth, TRACKER)) > TRACKER.tolerance,
    'alle 16:00 la protezione deve stare lontana dall’inseguimento');
  for (const row of maintenance.rows) {
    assert.deepEqual(reading(year, row, now, sample), { expected: TRACKER.stow, value: TRACKER.stow }, row.id);
  }
  const after = maintenanceView(year, day.end - 1, { customer: false });
  assert.equal(after.grandine[0].protezione_al, iso(hail.stowTo));
  assert.equal(after.grandine[0].grandine_al, iso(hail.hailTo));
  assert.equal(after.oggi.inclinazione.fuori_soglia, 0);
});

test('in protezione è fuori soglia la fila che non raggiunge l’angolo comandato', () => {
  const now = at('2023-08-28', '16:00');
  const blocked = { ...year, maintenance: { ...maintenance, stuck: [{ ...stuck, from: hail.stowFrom, to: hail.stowTo }] } };
  const view = maintenanceView(blocked, now, { customer: false });
  assert.deepEqual(view.oggi.inclinazione, { previsti: 100, verificati: 100, fuori_soglia: 1 });
  assert.deepEqual(view.file_ferme, ['F031']);
  const day = dayOf('2023-08-28');
  const f031 = maintenance.rows.find(row => row.id === 'F031');
  assert.deepEqual(reading(blocked, f031, now, day.samples[(now - day.start) / year.quarter]),
    { expected: TRACKER.stow, value: stuck.angle });
});

test('le tre funzioni servono la Manutenzione e il cliente non riceve le misure', async t => {
  const release = process.env.SOLAR_OAK_PERFORMANCE_TEST_RELEASE ?? prepare().release;
  const load = async name => (await import(pathToFileURL(path.join(release, 'functions', name, 'index.mjs')).href)).default;
  const [cabina, performance, portal] = await Promise.all(['cabina-anno', 'performance-turno', 'portale-cliente'].map(load));
  const site = 'demo-fossano-5mwp';
  const origin = 'https://manutenzione-fossano.test';
  const route = (name, query) => origin + '/.netlify/functions/' + name + '?' + query;
  const states = [];
  const outbound = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const action = url.split('/').at(-1);
    const params = JSON.parse(options.body);
    const role = options.headers.Authorization.split(' ')[1].split('.')[0];
    if (action === 'fossano_accesso') return Response.json({ site, role });
    if (action === 'fossano_ticket_operazioni') return Response.json({ ticket: params.p_ticket, action: params.p_action });
    assert.equal(action, 'fossano_ticket_stati');
    states.push(params);
    return Response.json({ 'TRK-001': { claimed: true, owner: 'Operatore QA' } });
  });
  const get = (name, query, role) => new Request(route(name, query), { headers: !role ? {}
    : name === 'portale-cliente' ? { Cookie: '__Host-solar-oak-portale=' + role + '.test.token' }
      : { Authorization: 'Bearer ' + role + '.test.token' } });
  const moment = 'manutenzione=1&giorno=2023-08-23&ora=12:00';

  // Cabina senza gettone: la vista simulata, nessuna chiamata, nessun work
  const open = await cabina(get('cabina-anno', moment));
  assert.equal(open.status, 200);
  const simulated = await open.json();
  assert.equal(outbound.mock.calls.length, 0);
  assert.equal(simulated.origin, 'simulazione');
  assert.equal(simulated.work, undefined);
  assert.equal(simulated.access, undefined);
  assert.deepEqual(simulated, JSON.parse(JSON.stringify(maintenanceView(year, at('2023-08-23', '12:00'), { customer: false }))));
  // giorno senza ora: fine di quel giorno, non il giorno dopo
  assert.equal((await (await cabina(get('cabina-anno', 'manutenzione=1&giorno=2023-08-23'))).json()).oggi.giorno, '2023-08-23');
  assert.equal((await (await cabina(get('cabina-anno', 'manutenzione=1&giorno=2023-08-23&ora=23:59'))).json()).oggi.giorno, '2023-08-23');
  assert.equal((await cabina(get('cabina-anno', 'manutenzione=1&giorno=2024-01-01'))).status, 404);
  assert.equal((await cabina(new Request(route('cabina-anno', moment), { method: 'POST' }))).status, 405);
  assert.equal((await cabina(get('cabina-anno', moment + '&collaudo=cl06', 'operator'))).status, 400);
  assert.equal(outbound.mock.calls.length, 0);

  // Cabina pilota: accesso verificato, stati dei ticket della vista
  assert.equal((await cabina(get('cabina-anno', moment + '&pilota=1'))).status, 401);
  assert.equal((await cabina(get('cabina-anno', moment + '&pilota=1', 'client'))).status, 403);
  const pilot = await (await cabina(get('cabina-anno', moment + '&pilota=1', 'operator'))).json();
  assert.deepEqual(pilot.access, { site, role: 'operator' });
  assert.deepEqual(pilot.work, { 'TRK-001': { claimed: true, owner: 'Operatore QA' } });
  assert.deepEqual(states.at(-1), { p_refs: simulated.ticket.map(ticket => ticket.id), p_view: 'cabina' });

  // Performance: dopo il suo controllo d'accesso, vista interna più work
  assert.equal((await performance(get('performance-turno', moment, 'client'))).status, 403);
  const analysis = await (await performance(get('performance-turno', moment, 'analyst'))).json();
  assert.deepEqual(states.at(-1), { p_refs: simulated.ticket.map(ticket => ticket.id), p_view: 'performance' });
  assert.deepEqual(analysis, { ...simulated, work: pilot.work });

  // Portale: vista del cliente, senza misure e senza work
  const calls = states.length;
  assert.equal((await portal(get('portale-cliente', moment))).status, 401);
  assert.equal((await portal(get('portale-cliente', moment, 'operator'))).status, 403);
  const response = await portal(get('portale-cliente', moment, 'client'));
  assert.equal(response.status, 200);
  const corpo = await response.json();
  assert.equal(states.length, calls);
  assert.deepEqual(corpo.ticket.map(ticket => ticket.id), simulated.ticket.map(ticket => ticket.id));
  // il cliente ha gli stessi conteggi, senza le zone d'erba e le loro immagini
  const { zone, ...vegetazione } = simulated.oggi.vegetazione;
  assert.ok(zone.length === 6 && zone.every(item => item.immagine));
  assert.deepEqual(corpo.oggi, { ...simulated.oggi, vegetazione });
  for (const key of secret) assert.ok(!JSON.stringify(corpo).includes(key), key);
  assert.equal(corpo.work, undefined);

  // la gestione dei ticket accetta i nomi nuovi TRK-nnn e SFA-nnn, con lo stesso formato fisso
  for (const id of ['TRK-001', 'SFA-032']) {
    const managed = await cabina(get('cabina-anno', 'gestione=1&ticket=' + id, 'operator'));
    assert.equal(managed.status, 200, id);
    assert.deepEqual(await managed.json(), { ticket: id, action: 'read' });
  }
  for (const id of ['TRK-1', 'SFA-0321', 'GRA-001']) assert.equal((await cabina(get('cabina-anno', 'gestione=1&ticket=' + id, 'operator'))).status, 400, id);

  // R2: la vista interna entra nel calendario per la Cabina, mai in quello del cliente
  const calendar = await (await cabina(get('cabina-anno', 'giorno=2023-08-23&ora=12:00'))).json();
  assert.deepEqual(calendar.maintenance, simulated);
  // la Cabina, senza gettone, vede la fila ferma e il ticket aperto alle 12:00 del 23 agosto
  assert.deepEqual(calendar.maintenance.file_ferme, ['F031']);
  const trk = calendar.maintenance.ticket.find(ticket => ticket.id === 'TRK-001');
  assert.equal(trk.chiuso_il, null);
  assert.equal(trk.punto, 'Fila F031');
  const customerYear = await (await portal(get('portale-cliente', 'anno=1&giorno=2023-08-23&ora=12:00', 'client'))).json();
  assert.equal(customerYear.day.date, '2023-08-23');
  assert.equal(customerYear.maintenance, undefined);
  for (const key of secret) assert.ok(!JSON.stringify(customerYear).includes(key), key);
});
