const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const engine = require('../cabina-simulazione.js');
const { simulated, operational } = require('../cabina-parco-fonti.js');
const { follow } = require('../orologio-turno.js');

const now = Date.parse('2026-11-27T10:00:00Z');
const base = { site_id: 'TEST' };
const row = { ...base, filare_id: 'F1', x0: 0, y0: 0, x1: 90, y1: 0, stato: 'pulito' };
const pulse = { ...base, robot_id: 'R1', ts: new Date(now).toISOString(), x_m: 0, y_m: 0, stato: 'CLEAN',
  batteria_pct: 0, filare_id: 'F1', missione_id: 'M1', origine: 'reale' };

test('simulazione a ciclo automatico con la stessa fonte temporale per tutti i quadri', () => {
  const sim = simulated(engine, 1000);
  const start = sim.read(1000);
  assert.equal(start.turn, 0);
  assert.equal(start.fleet[0].phase, 'Ispezione');
  assert.equal(start.cases[0].id, 'RESA-01');
  const closure = sim.read(240_000);
  assert.equal(closure.evidence.confirmed, true);
  assert.ok(closure.reports.every(report => report.ticketId === closure.cases[0].id));
  assert.equal(sim.read(261_000).turn, 1);
});

test('le viste collegate seguono gli stessi campioni della Cabina anche al cambio turno', () => {
  const key = now.toString(36);
  const cabina = simulated(engine, { clock: 1000, key });
  const link = key + '-1';
  for (const elapsed of [0, 109200, 118000, 137000, 179000, 225550, 225570, 259990, 260000, 261000]) {
    const state = cabina.read(1000 + elapsed);
    assert.deepEqual(follow(link, now + elapsed), { turn: state.turnId, at: state.lastSample });
  }
  assert.equal(follow(link, now - 1), null);
  assert.equal(follow('collaudo', now), null);
});

test('letture operative filtrate sul sito, valori zero conservati e posizioni vecchie escluse', () => {
  const input = {
    site: { ...base, name: 'Collaudo' }, rows: [row, { ...row, site_id: 'ALTRO' }, { ...row, filare_id: 'F2', x0: null }],
    heartbeat: [pulse, { ...pulse, robot_id: 'R2', ts: new Date(now-17_000).toISOString() }, { ...pulse, site_id: 'ALTRO', robot_id: 'R3' }],
    production: [{ ...base, giorno: '2026-11-25', mwh: null }, { ...base, giorno: '2026-11-26', mwh: 0 }],
    incidents: [{ ...base, incident_id: 'I1', level: 'L3', kind: 'allarme', summary: 'Verifica' }, { site_id: 'ALTRO', incident_id: 'I2' }],
  };
  const state = operational('TEST', input, now);
  assert.deepEqual(state.rows.map(item => item.id), ['F1']);
  assert.deepEqual(state.fleet.map(item => [item.id, item.x, item.battery, item.row, item.available]),
    [['R1', 0, 0, 'F1', true], ['R2', null, null, null, false]]);
  assert.equal(state.production.length, 1);
  assert.equal(state.production[0].mwh, 0);
  assert.deepEqual(state.cases.map(item => item.id), ['I1']);
  assert.equal(state.incidentsAvailable, true);
  assert.equal(operational('TEST', { ...input, errors: ['v_incident_open'] }, now).incidentsAvailable, false);
});

test('origine simulata conservata nel banco anche con battito recente', () => {
  const state = operational('TEST', { rows: [row], heartbeat: [pulse], origin: [{ ...base, modo: 'banco' }] }, now);
  assert.equal(state.banco, true);
  assert.equal(state.fleet[0].source, 'Simulato');
  assert.equal(state.fleet[0].x, 0);
  assert.equal(state.incidentsAvailable, false);
});

test('il percorso ufficiale monta un solo widget e blocca l’accesso ai servizi nella simulazione', () => {
  const html = fs.readFileSync(path.join(__dirname, '../cabina_di_regia.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  for (const [, content] of scripts) new vm.Script(content);
  assert.equal((html.match(/<template id="cabina-parco-ui">/g) || []).length, 1);
  assert.equal((html.match(/<div id="app"/g) || []).length, 1);
  assert.doesNotMatch(html, /id="presentazione-parco"|id="vistaParco"/);
  assert.match(html, /SolarOakVistaCabina\.mount\(host/);
  assert.match(html, /const host = \$\('#app'\)/);
  assert.match(html, /montaCabina\(\{mode:'operativo', read:leggiParcoOperativo\}\)/);
  assert.match(html, /montaCabina\(await window\.SolarOakCabinaAnno\.open\(\)\)/);
  assert.match(html, /else if \(SIMULAZIONE_CABINA\) montaCabina\(window\.SolarOakFontiCabina\.simulated\(window\.SolarOakDemo\)\);\s*else riprendiSessione\(\)/);
  const ready = () => {
    const head = [];
    return { head, documentElement: {dataset: {}}, createElement: () => ({}), setHead() { this.head = {append: value => head.push(value)}; }};
  };
  const run = search => {
    const document = ready();
    const elements = document.head;
    document.setHead();
    vm.runInNewContext(scripts[0][1], { document, location: { search, hash: '' }, URLSearchParams });
    return { elements, mode: document.documentElement.dataset.cabina };
  };
  const demo = run('?modalita=simulazione');
  assert.equal(demo.mode, 'simulazione');
  assert.equal(demo.elements[0].content, "connect-src 'self'");
  assert.equal(run('?modalita=simulazione&vista=turno').elements[0].content, "connect-src 'none'");
  assert.equal(run('').elements.length, 0);
});
