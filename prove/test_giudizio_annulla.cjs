const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Un giudizio entra in una tabella che non si cancella: «Annulla» non deve
// scrivere niente, e un doppio clic non deve scrivere due volte.
const html = readFileSync(path.join(__dirname, '..', 'cabina_di_regia.html'), 'utf8');
const source = html.match(/async function giudica\([\s\S]*?\r?\n}\r?\n/)?.[0];

function cabina({ answer, reply }) {
  const calls = [], alerts = [];
  let reloads = 0;
  const buttons = [{ disabled: false }, { disabled: false }, { disabled: false }];
  const button = { parentElement: { querySelectorAll: () => buttons } };
  const context = {
    prompt: () => answer,
    alert: message => alerts.push(message),
    carica: () => { reloads++; },
    rpc: async (name, args) => { calls.push({ name, args, disabled: buttons.map(b => b.disabled) }); return reply(); },
  };
  vm.runInNewContext(source + '\nthis.giudica = giudica;', context);
  return { giudica: (...args) => context.giudica(...args, button), calls, alerts, buttons, reloads: () => reloads };
}

test('la cabina ha una sola funzione giudica', () => assert.ok(source, 'giudica() non trovata'));

test('Annulla non registra nessun giudizio', async () => {
  const c = cabina({ answer: null, reply: async () => ({ esito: 'registrato' }) });
  await c.giudica(7, 'sbagliata');
  assert.equal(c.calls.length, 0);
  assert.equal(c.reloads(), 0);
});

test('con la nota il giudizio parte una volta, a bottoni spenti', async () => {
  const c = cabina({ answer: ' andava rinviata ', reply: async () => ({ esito: 'registrato' }) });
  await c.giudica(7, 'sbagliata');
  assert.equal(c.calls.length, 1);
  assert.deepEqual({ ...c.calls[0].args }, { p_decision_id: 7, p_verdetto: 'sbagliata', p_nota: 'andava rinviata', p_cosa_andava_fatto: 'andava rinviata' });
  assert.deepEqual(c.calls[0].disabled, [true, true, true]);
  assert.equal(c.reloads(), 1);
});

test('un secondo clic mentre il primo è in corso non scrive di nuovo', async () => {
  const pending = [];
  const c = cabina({ answer: 'ok', reply: () => new Promise(resolve => pending.push(resolve)) });
  const clicks = [c.giudica(7, 'giusta'), c.giudica(7, 'giusta')];
  await new Promise(resolve => setImmediate(resolve));
  pending.forEach(resolve => resolve({ esito: 'registrato' }));
  await Promise.all(clicks);
  assert.equal(c.calls.length, 1);
});

test('se la rete cade il giudizio non si perde in silenzio', async () => {
  const c = cabina({ answer: 'ok', reply: async () => { throw new TypeError('Failed to fetch'); } });
  await c.giudica(7, 'giusta');
  assert.equal(c.alerts.length, 1);
  assert.match(c.alerts[0], /Non registrato/);
  assert.deepEqual(c.buttons.map(b => b.disabled), [false, false, false]);
});
