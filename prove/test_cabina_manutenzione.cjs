const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { calendar } = require('../netlify/lib/anno-fossano.cjs');

const year = buildYear(meteo);
const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);

// Gli script della Cabina sono del browser: si caricano con un window finto, sullo stesso calendario del server.
function browser(location = { href: 'https://cabina.test/cabina_di_regia.html?modalita=simulazione', search: '' }, fetch) {
  const window = { SolarOakDemo: require('../cabina-simulazione.js'), SolarOakTempoFossano: require('../netlify/lib/tempo-fossano.js') };
  const context = { window, location, fetch, URL, URLSearchParams, AbortController, AbortSignal, setInterval, clearInterval,
    document: { hidden: false, addEventListener() {}, removeEventListener() {} }, performance: { now: () => 0 } };
  for (const name of ['fossano-anno.js', 'cabina-fossano-anno.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context);
  }
  return window;
}

const payloadOf = query => JSON.parse(JSON.stringify(calendar(year, epoch, new URL('https://cabina.test/?' + query), 'cabina')));

async function frameOf(query, change = payload => payload) {
  const window = browser();
  const payload = change(payloadOf(query));
  const connection = await window.SolarOakAnno.connect(async () => payload, new URLSearchParams(query).get('giorno'));
  const view = connection.frame(0);
  connection.stop();
  return { window, view, state: window.SolarOakCabinaAnno.operations(view) };
}

test('il 23 agosto alle 12:00 la fila F031 è ferma e TRK-001 è un caso aperto della Cabina nel settore B', async () => {
  const { view, state } = await frameOf('giorno=2023-08-23&ora=12:00');
  assert.deepEqual([...state.stuck], ['F031']);
  assert.equal(state.protection, false);
  const trk = state.cases.find(item => item.id === 'TRK-001');
  assert.equal(trk.label, 'Fila ferma');
  assert.equal(trk.owner, 'Cabina');
  assert.equal(trk.area, 'B');
  assert.notEqual(trk.status, 'Chiuso');
  assert.match(trk.reason, /F031/);
  // un caso per ogni ticket di manutenzione aperto, nessuno per quelli già chiusi
  const open = view.payload.maintenance.ticket.filter(ticket => ticket.chiuso_il === null);
  const maintained = state.cases.filter(item => /^(TRK|SFA)-/.test(item.id));
  assert.deepEqual(maintained.map(item => item.id).sort(), open.map(ticket => ticket.id).sort());
  for (const item of maintained) assert.equal(item.owner, 'Cabina');
  for (const item of maintained.filter(entry => entry.id.startsWith('SFA-'))) assert.equal(item.label, 'Erba oltre soglia');
});

test('il 22 agosto l’apertura di TRK-001 entra nel registro, con il suo ticket', async () => {
  const { state } = await frameOf('giorno=2023-08-22&ora=12:00');
  const opened = state.events.find(event => event.ticket === 'TRK-001');
  assert.equal(opened.title, 'Fila ferma');
  assert.equal(opened.actor, 'Cabina');
});

test('il 28 agosto la protezione dalla grandine ha un evento all’avviso e uno alla fine', async () => {
  const during = await frameOf('giorno=2023-08-28&ora=16:00');
  assert.equal(during.state.protection, true);
  assert.deepEqual([...during.state.stuck], []);
  assert.equal(during.state.events.filter(event => event.title === 'Protezione dalla grandine').length, 1);
  const after = await frameOf('giorno=2023-08-28&ora=19:00');
  assert.equal(after.state.protection, false);
  const events = after.state.events.filter(event => event.title === 'Protezione dalla grandine');
  assert.equal(events.length, 2);
  assert.ok(events[0].minute < events[1].minute);
  assert.notEqual(events[0].detail, events[1].detail);
  const before = await frameOf('giorno=2023-08-28&ora=09:00');
  assert.equal(before.state.protection, false);
  assert.equal(before.state.events.filter(event => event.title === 'Protezione dalla grandine').length, 0);
});

test('senza la vista di manutenzione (il cliente non la riceve) la Cabina disegna comunque', async () => {
  const { state } = await frameOf('giorno=2023-08-23&ora=12:00', payload => { delete payload.maintenance; return payload; });
  assert.deepEqual([...state.stuck], []);
  assert.equal(state.protection, false);
  assert.ok(!state.cases.some(item => /^(TRK|SFA)-/.test(item.id)));
});

test('il collegamento alla Manutenzione porta con sé giorno e ora della Cabina in archivio', async () => {
  const at = await frameOf('giorno=2023-08-23&ora=12:00');
  const base = './manutenzione.html?da=cabina&modalita=simulazione';
  assert.equal(at.window.SolarOakAnno.calendarHref(base, at.view),
    '/manutenzione.html?da=cabina&modalita=simulazione&giorno=2023-08-23&ora=12%3A00');
  // a fine giornata non c'è un'ora da portare
  const end = await frameOf('giorno=2023-08-23');
  assert.equal(end.window.SolarOakAnno.calendarHref(base, end.view), '/manutenzione.html?da=cabina&modalita=simulazione&giorno=2023-08-23');
});

test('con un’ora oltre l’ultimo quarto d’ora il collegamento non porta ora=00:00', async () => {
  const late = await frameOf('giorno=2023-08-23&ora=23:50');
  assert.equal(late.view.calendar.at, late.view.day.end);
  assert.equal(late.window.SolarOakAnno.calendarHref('./manutenzione.html?da=cabina&modalita=simulazione', late.view),
    '/manutenzione.html?da=cabina&modalita=simulazione&giorno=2023-08-23');
  // l'ultimo quarto d'ora vero si porta ancora
  const last = await frameOf('giorno=2023-08-23&ora=23:45');
  assert.match(last.window.SolarOakAnno.calendarHref('./manutenzione.html', last.view), /&ora=23%3A45$/);
});

test('dalla Cabina pilota si apre la Manutenzione vera, dalla simulazione quella simulata', async () => {
  const { window, view } = await frameOf('giorno=2023-08-23&ora=12:00');
  assert.deepEqual({ ...window.SolarOakCabinaAnno.maintenanceLink(view, true) },
    { href: '/manutenzione.html?da=cabina&giorno=2023-08-23&ora=12%3A00', label: 'Manutenzione' });
  assert.deepEqual({ ...window.SolarOakCabinaAnno.maintenanceLink(view, false) },
    { href: '/manutenzione.html?da=cabina&modalita=simulazione&giorno=2023-08-23&ora=12%3A00', label: 'Manutenzione simulata' });
});

test('una vista di manutenzione senza ticket né grandine non ferma la Cabina', async () => {
  const { state } = await frameOf('giorno=2023-08-23&ora=12:00', payload => {
    delete payload.maintenance.ticket;
    delete payload.maintenance.grandine;
    return payload;
  });
  assert.deepEqual([...state.stuck], ['F031']);
  assert.equal(state.protection, false);
  assert.ok(!state.cases.some(item => /^(TRK|SFA)-/.test(item.id)));
  assert.ok(state.cases.length > 0);
});

test('la Cabina chiede al calendario lo stesso giorno e la stessa ora dell’indirizzo', async () => {
  const asked = [];
  const location = { href: 'https://cabina.test/cabina_di_regia.html?giorno=2023-08-23&ora=12:00', search: '?giorno=2023-08-23&ora=12:00' };
  const window = browser(location, async url => { asked.push(url); return { ok: true, json: async () => payloadOf('giorno=2023-08-23&ora=12:00') }; });
  const source = await window.SolarOakCabinaAnno.open({});
  source.stop();
  const params = new URLSearchParams(asked[0].split('?')[1]);
  assert.equal(params.get('giorno'), '2023-08-23');
  assert.equal(params.get('ora'), '12:00');
});
