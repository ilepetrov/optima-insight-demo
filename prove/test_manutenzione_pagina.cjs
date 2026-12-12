// La pagina Manutenzione legge Fossano: indirizzi, stati, grandine, immagine, rete con un finto fetch.
// Nessuna credenziale vera: i gettoni sono finti e fetch è una finzione (regola 6, nessuna scrittura).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
function carica() {
  const window = { SolarOakPerformanceConfig: {} };
  // senza la pagina (getElementById vuoto) lo script espone solo i suoi pezzi puri
  vm.runInNewContext(fs.readFileSync(path.join(root, 'manutenzione.js'), 'utf8'), {
    window, document: { getElementById: () => null }, location: { search: '', protocol: 'https:' }, URLSearchParams, Intl, Date, Map, Number,
    AbortSignal, JSON, Error, Object, fetch: () => { throw new Error('fetch non previsto'); },
  });
  return window.SolarOakManutenzione;
}
// gli oggetti nascono in un altro contesto di vm: si confrontano come JSON
const m = Object.fromEntries(Object.entries(carica()).map(([nome, f]) => [nome, (...a) => { const r = f(...a); return typeof r?.then === 'function' ? r.then(v => JSON.parse(JSON.stringify(v ?? null))) : JSON.parse(JSON.stringify(r ?? null)); }]));
const q = text => new URLSearchParams(text);

test('da dove legge: quattro strade, giorno e ora passano così come arrivano', () => {
  assert.deepEqual(m.indirizzo('cabina', true, q('modalita=simulazione&giorno=2023-08-23&ora=12:00')),
    { url: '/.netlify/functions/cabina-anno?manutenzione=1&giorno=2023-08-23&ora=12%3A00', accesso: 'nessuno' });
  assert.deepEqual(m.indirizzo('cabina', false, q('giorno=2023-08-28&ora=16:00')),
    { url: '/.netlify/functions/cabina-anno?manutenzione=1&pilota=1&giorno=2023-08-28&ora=16%3A00', accesso: 'gettone' });
  assert.deepEqual(m.indirizzo('performance', false, q('')), { url: '/.netlify/functions/performance-turno?manutenzione=1', accesso: 'gettone' });
  assert.deepEqual(m.indirizzo('portale', false, q('giorno=2023-08-23')),
    { url: '/.netlify/functions/portale-cliente?manutenzione=1&giorno=2023-08-23', accesso: 'cookie' });
  // la simulazione non usa mai il gettone, nemmeno arrivando dal portale
  assert.deepEqual(m.indirizzo('portale', true, q('giorno=2023-08-23')),
    { url: '/.netlify/functions/cabina-anno?manutenzione=1&giorno=2023-08-23', accesso: 'nessuno' });
  assert.equal(m.indirizzo('performance', true, q('')).url, '/.netlify/functions/cabina-anno?manutenzione=1');
});

test('lo stato viene da work e da chiuso_il; un buco non si traveste', () => {
  const aperto = { id: 'TRK-001', chiuso_il: null };
  assert.equal(m.statoDi({ ...aperto, chiuso_il: '2023-08-24T09:00:00.000Z' }, {}), 'Chiuso');
  assert.equal(m.statoDi(aperto, { 'TRK-001': { claimed: true, owner: 'Operatore QA' } }), 'In carico a Solar Oak');
  assert.equal(m.statoDi(aperto, {}), 'Da prendere in carico');            // work vuoto (compito 11): nessun errore
  assert.equal(m.statoDi(aperto, undefined), 'Aperto');                      // il cliente non riceve work
  assert.equal(m.statoDi(aperto, null), 'Assegnazione non disponibile');     // servizio che non risponde
  assert.equal(m.statoDi(aperto, undefined, true), 'In carico a Solar Oak'); // presa in carico locale della simulazione
});

test('la grandine: avviso, protezione, grandine; protezione_al null è «in corso», non un dato mancante', () => {
  const evento = { id: 'GRA-1', avviso_il: '2023-08-28T10:00:00.000Z', protezione_dal: '2023-08-28T10:05:00.000Z', protezione_al: null,
    grandine_dal: '2023-08-28T10:30:00.000Z', grandine_al: null };
  const f = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
  const righe = m.grandineRighe(evento, f);
  assert.deepEqual(righe.map(r => r[0]), ['Avviso', 'Protezione dalle file', 'Grandine']);
  assert.match(righe[1][1], /^dal .+ · in corso$/);
  assert.match(righe[2][1], /^dal .+ · in corso$/);
  assert.equal(m.fraseProtezione(evento), 'La piattaforma Solar Oak ha messo le file in protezione all\'avviso');
  const futuro = m.grandineRighe({ ...evento, protezione_dal: null, protezione_al: null, grandine_dal: null }, f);
  assert.equal(futuro[1][1], 'non ancora iniziata');
  assert.equal(futuro[2][1], 'non ancora iniziata');
  assert.equal(m.fraseProtezione({ ...evento, protezione_dal: null }), '');
  const finito = m.grandineRighe({ ...evento, protezione_al: '2023-08-28T11:00:00.000Z', grandine_al: '2023-08-28T10:50:00.000Z' }, f);
  assert.match(finito[1][1], /^dal .+ al .+$/);
});

test('una data che manca si legge «non indicato»: niente 1970, niente errore che ferma la pagina', () => {
  const f = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
  for (const avviso of [null, undefined, '', 'non una data']) {
    const righe = m.grandineRighe({ id: 'GRA-1', avviso_il: avviso, protezione_dal: null, protezione_al: null, grandine_dal: null, grandine_al: null }, f);
    assert.equal(righe[0][1], 'non indicato', String(avviso));
  }
  assert.equal(m.rigaData({ id: 'TRK-001', aperto_il: null, chiuso_il: null }, f), 'Ticket TRK-001 · Aperto il non indicato');
  assert.equal(m.rigaData({ id: 'SFA-031', chiuso_il: '2023-08-23T06:00:00.000Z' }, f), 'Ticket SFA-031 · Aperto il non indicato · Chiuso il 23/08/23, 08:00');
  assert.equal(m.rigaData({ id: 'TRK-001', aperto_il: '2023-08-22T07:00:00.000Z', chiuso_il: null }, f), 'Ticket TRK-001 · Aperto il 22/08/23, 09:00');
});

test('l\'immagine dell\'erba: solo i quattro file, testo alternativo con la zona, mai nel portale', () => {
  const rilevazione = { immagine: './icone/erba-alta.svg' };
  assert.deepEqual(m.immagineDi(rilevazione, 'Sotto i pannelli'), { src: './icone/erba-alta.svg', alt: 'Immagine simulata · Sotto i pannelli' });
  for (const nome of ['bassa', 'media', 'tagliata']) assert.ok(m.immagineDi({ immagine: `./icone/erba-${nome}.svg` }, 'X'));
  assert.equal(m.immagineDi({ immagine: null }, 'X'), null);
  assert.equal(m.immagineDi({}, 'X'), null);
  assert.equal(m.immagineDi(undefined, 'X'), null);
  assert.equal(m.immagineDi({ immagine: 'https://esempio.test/x.svg' }, 'X'), null);
  assert.equal(m.immagineDi({ immagine: './icone/erba-alta.svg/../../x' }, 'X'), null);
});

test('le zone d\'erba: altezza e immagine per i ruoli interni, niente al cliente, nessuna immagine senza misura', () => {
  const oggi = { vegetazione: { previsti: 2, verificati: 1, fuori_soglia: 0, zone: [
    { id: 'C', nome: 'Settore C · sotto i pannelli', zona: 'sotto_moduli', altezza: 6.9, immagine: './icone/erba-tagliata.svg' },
    { id: 'PER', nome: 'Perimetro', zona: 'perimetro', altezza: null, immagine: null }] } };
  assert.deepEqual(m.zoneErba(oggi, false), [
    { nome: 'Settore C · sotto i pannelli', altezza: '6,9 cm',
      immagine: { src: './icone/erba-tagliata.svg', alt: 'Immagine simulata · Settore C · sotto i pannelli' } },
    { nome: 'Perimetro', altezza: 'non misurato', immagine: null }]);
  assert.deepEqual(m.zoneErba(oggi, true), []);
  // la vista del cliente non ha il campo: nessuna zona, nessuna immagine
  assert.deepEqual(m.zoneErba({ vegetazione: { previsti: 6, verificati: 6, fuori_soglia: 0 } }, false), []);
  const html = fs.readFileSync(path.join(root, 'manutenzione.html'), 'utf8');
  assert.match(html, /<ul id="zone-erba"[^>]*hidden><\/ul>/);
});

test('la rete: gettone finto sul ramo cabina, cookie sul portale, 401 diventa status 401', async () => {
  const chiamate = [];
  const finto = risposta => async (url, opzioni) => { chiamate.push({ url, opzioni }); return risposta; };
  const ok = body => new Response(JSON.stringify(body), { status: 200 });
  const vista = await m.leggi(m.indirizzo('cabina', false, q('')), { token: 'gettone.finto.test' }, finto(ok({ configurato: true })));
  assert.deepEqual(vista, { configurato: true });
  assert.equal(chiamate[0].opzioni.headers.Authorization, 'Bearer gettone.finto.test');
  await m.leggi(m.indirizzo('portale', false, q('')), null, finto(ok({})));
  assert.equal(chiamate[1].opzioni.headers.Authorization, undefined);
  await m.leggi(m.indirizzo('cabina', true, q('')), null, finto(ok({})));
  assert.equal(chiamate[2].opzioni.headers.Authorization, undefined);
  await assert.rejects(m.leggi(m.indirizzo('cabina', false, q('')), { token: 'gettone.finto.test' }, finto(new Response('{"error":"Sessione scaduta. Accedi di nuovo."}', { status: 401 }))),
    { status: 401 });
  await assert.rejects(m.leggi(m.indirizzo('cabina', false, q('')), null, finto(ok({}))), { status: 401 }); // gettone mancante: non si chiama la rete
  assert.equal(chiamate.length, 4); // il gettone mancante non ha chiamato la rete
});

// La pagina intera su un DOM finto minimo (solo gli elementi che il caricamento tocca) e una rete che risponde 401.
async function paginaScaduta(search) {
  const nodi = new Map();
  const nodo = () => ({ hidden: false, textContent: '', href: '', value: '', replaceChildren() {}, append() {}, addEventListener() {} });
  const document = { getElementById: id => nodi.get(id) ?? nodi.set(id, nodo()).get(id) };
  const progetto = { dimenticata: 0, readSession: () => ({ token: 'gettone.finto.test' }), forgetSession() { this.dimenticata++; } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'manutenzione.js'), 'utf8'), {
    window: { SolarOakPerformanceConfig: progetto }, document, location: { search, protocol: 'https:' }, URLSearchParams, AbortSignal,
    Option: function () {}, fetch: async () => new Response('{"error":"Sessione scaduta. Accedi di nuovo."}', { status: 401 }),
  });
  for (let i = 0; i < 100 && nodi.get('stato').textContent !== 'Sessione scaduta. Accedi di nuovo.'; i++) await new Promise(r => setTimeout(r, 10));
  return { dimenticata: progetto.dimenticata, stato: nodi.get('stato').textContent, accesso: !nodi.get('accesso').hidden };
}

test('un 401 dal Portale non fa uscire il personale da Cabina e Performance; il gettone scaduto sì', async () => {
  // personale con la sessione nella stessa scheda che apre la Manutenzione del Portale: il cookie è scaduto, la sessione resta
  assert.deepEqual(await paginaScaduta('?da=portale'), { dimenticata: 0, stato: 'Sessione scaduta. Accedi di nuovo.', accesso: false });
  // dalla Cabina pilota e da Performance il gettone scaduto si dimentica e si chiede l'accesso
  assert.deepEqual(await paginaScaduta('?da=cabina'), { dimenticata: 1, stato: 'Sessione scaduta. Accedi di nuovo.', accesso: true });
  assert.deepEqual(await paginaScaduta('?da=performance'), { dimenticata: 1, stato: 'Sessione scaduta. Accedi di nuovo.', accesso: true });
  // la simulazione non usa la sessione: non la tocca
  assert.equal((await paginaScaduta('?da=cabina&modalita=simulazione')).dimenticata, 0);
});

test('prendere in carico e annotare: stesso percorso della Cabina, requestId nuovo', async () => {
  const chiamate = [];
  const finto = async (url, opzioni) => { chiamate.push({ url, opzioni }); return new Response('{"ticket":"TRK-001"}', { status: 200 }); };
  const sessione = { token: 'gettone.finto.test' };
  await m.gestisci('TRK-001', { action: 'claim' }, sessione, finto);
  await m.gestisci('SFA-032', { action: 'note', note: 'Passo domani', next: 'Sfalcio', requestId: 'id-1' }, sessione, finto);
  assert.equal(chiamate[0].url, '/.netlify/functions/cabina-anno?gestione=1&ticket=TRK-001');
  assert.equal(chiamate[0].opzioni.method, 'POST');
  assert.deepEqual(JSON.parse(chiamate[0].opzioni.body), { action: 'claim' });
  assert.equal(chiamate[1].url, '/.netlify/functions/cabina-anno?gestione=1&ticket=SFA-032');
  assert.deepEqual(JSON.parse(chiamate[1].opzioni.body), { action: 'note', note: 'Passo domani', next: 'Sfalcio', requestId: 'id-1' });
  assert.equal(chiamate[1].opzioni.headers.Authorization, 'Bearer gettone.finto.test');
});

test('l\'html e il css: «Dati di prova» sempre visibile, «Registra nota», sezione grandine, niente demo né vecchie RPC', () => {
  const html = fs.readFileSync(path.join(root, 'manutenzione.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'manutenzione.js'), 'utf8');
  assert.match(html, /<p id="simulato">Dati di prova/);
  assert.doesNotMatch(html, /id="simulato"[^>]*hidden/);
  assert.match(html, /Registra nota/);
  assert.doesNotMatch(html, /Chiudi ticket/);
  assert.match(html, /Protezione dalla grandine/);
  assert.doesNotMatch(js, /manutenzione_quadro|manutenzione_ticket|Parco dimostrativo|DEMO-/);
  assert.match(js, /Fossano \(CN\)/);
  assert.match(js, /crypto\.randomUUID\(\)/);
});

test('le quattro immagini: leggere, con la scritta dentro, elencate tra i file pubblici', () => {
  const prepara = fs.readFileSync(path.join(root, 'prove', 'prepara_netlify_performance.cjs'), 'utf8');
  for (const nome of ['bassa', 'media', 'alta', 'tagliata']) {
    const file = path.join(root, 'icone', `erba-${nome}.svg`);
    const svg = fs.readFileSync(file, 'utf8');
    assert.ok(fs.statSync(file).size < 4096, nome);
    assert.match(svg, /<svg[^>]+viewBox=/);
    assert.match(svg, />Dati di prova · immagine simulata</);
    assert.doesNotMatch(svg, /<script|href=|<image|xlink/i);
    assert.ok(prepara.includes(`'icone/erba-${nome}.svg'`), nome);
  }
});

test('percorso della pagina: work null dal server resta «non disponibile», senza pulsanti; la simulazione parte da «da prendere in carico»', () => {
  const voce = { id: 'TRK-001', chiuso_il: null };
  // Cabina con ruolo operator e servizio delle assegnazioni fermo
  assert.deepEqual(m.azioniDi(voce, { work: null }, true), { stato: 'Assegnazione non disponibile', prendi: false, nota: false });
  // Performance: stesso servizio fermo, nessun «Aperto» al posto del buco
  assert.equal(m.azioniDi(voce, { work: null }, false).stato, 'Assegnazione non disponibile');
  // Cabina con work noto
  assert.deepEqual(m.azioniDi(voce, { work: {} }, true), { stato: 'Da prendere in carico', prendi: true, nota: false });
  assert.deepEqual(m.azioniDi(voce, { work: { 'TRK-001': { claimed: true } } }, true), { stato: 'In carico a Solar Oak', prendi: false, nota: true });
  // simulazione: nessuna chiave work, stato locale
  assert.deepEqual(m.azioniDi(voce, {}, true), { stato: 'Da prendere in carico', prendi: true, nota: false });
  assert.deepEqual(m.azioniDi(voce, {}, true, true), { stato: 'In carico a Solar Oak', prendi: false, nota: true });
  // cliente: nessun work, nessuna azione
  assert.deepEqual(m.azioniDi(voce, {}, false), { stato: 'Aperto', prendi: false, nota: false });
});
