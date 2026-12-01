const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { prepare } = require('./prepara_netlify_performance.cjs');

// Tutti i token e le risposte sono finti; nessuna chiamata di rete.
const read = name => readFileSync(path.join(__dirname, '..', name), 'utf8');

function browser({ portal = { ok: true }, stored = { token: 'a.b.c', expires: Date.now() + 60000 } } = {}) {
  const calls = [], listeners = {}, session = new Map(), local = new Map();
  if (stored) session.set('solar-oak:performance:session', JSON.stringify(stored));
  const storage = map => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) });
  const window = {
    sessionStorage: storage(session), localStorage: storage(local), AbortSignal,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url.includes('/.netlify/functions/portale-cliente')) {
        if (portal instanceof Error) throw portal;
        return { ok: portal.ok, json: async () => ({}) };
      }
      return { ok: true, json: async () => ({}) };
    },
  };
  window.window = window;
  vm.runInNewContext(read('performance-config.js'), window);
  return { config: window.SolarOakPerformanceConfig, calls, listeners, session, local };
}

test('«Esci» chiude anche il Portale, la sessione Supabase e le altre schede', async () => {
  const b = browser();
  await b.config.logout();
  const portal = b.calls.find(call => call.url.endsWith('/.netlify/functions/portale-cliente'));
  assert.ok(portal, 'il cookie del Portale non viene cancellato');
  assert.equal(portal.options.method, 'POST');
  assert.deepEqual(JSON.parse(portal.options.body), { action: 'logout' });
  const auth = b.calls.find(call => call.url.includes('/auth/v1/logout'));
  assert.ok(auth, 'la sessione Supabase resta aperta');
  assert.equal(auth.options.headers.Authorization, 'Bearer a.b.c');
  assert.equal(b.session.size, 0);
  assert.ok(b.local.has('solar-oak:uscita'), 'le altre schede non vengono avvisate');
});

test('se il Portale non conferma, la sessione resta e l’errore si dice', async () => {
  for (const portal of [{ ok: false }, new TypeError('Failed to fetch')]) {
    const b = browser({ portal });
    await assert.rejects(b.config.logout(), /Uscita non confermata/);
    assert.equal(b.session.size, 1);
    assert.equal(b.local.size, 0);
  }
});

test('senza sessione nella scheda si chiude comunque il Portale', async () => {
  const b = browser({ stored: null });
  await b.config.logout();
  assert.equal(b.calls.length, 1);
  assert.ok(b.calls[0].url.endsWith('/.netlify/functions/portale-cliente'));
});

test('un’uscita da un’altra scheda svuota la sessione di questa', () => {
  const b = browser();
  let closed = 0;
  b.config.onLogout(() => { closed++; });
  b.listeners.storage({ key: 'altro' });
  assert.equal(closed, 0);
  b.listeners.storage({ key: 'solar-oak:uscita' });
  assert.equal(closed, 1);
  assert.equal(b.session.size, 0);
});

test('ogni «Esci» delle piattaforme passa dall’uscita comune', () => {
  for (const [file, pattern] of [
    ['performance.js', /el\('esci'\)\.addEventListener\('click', async[\s\S]{0,300}project\.logout\(\)/],
    ['utenti.js', /el\('admin-exit'\)\.addEventListener\('click', async[\s\S]{0,300}project\.logout\(\)/],
    ['portale-cliente.js', /el\('esci'\)\.addEventListener\('click', async[\s\S]{0,300}project\.logout\(\)/],
    ['cabina_di_regia.html', /\$\('#esci-pilota'\)\.onclick = async[\s\S]{0,300}project\.logout\(\)/],
  ]) assert.match(read(file), pattern, file);
  for (const file of ['performance.js', 'utenti.js', 'portale-cliente.js', 'cabina_di_regia.html']) {
    assert.match(read(file), /\.onLogout\(/, file + ' non ascolta le uscite delle altre schede');
  }
});

test('nessuna pagina del sito si può incorniciare', () => {
  const headers = readFileSync(path.join(prepare({ days: 1 }).publicDir, '_headers'), 'utf8');
  const global = headers.split(/\n(?=\/)/).find(block => block.startsWith('/*\n'));
  assert.match(global, /^\s+X-Frame-Options: DENY$/m);
});
