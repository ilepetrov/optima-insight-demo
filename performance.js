(() => {
  const project = window.SolarOakPerformanceConfig;
  const { categories, moments, selection, snapshot, timeLabel } = window.SolarOakPerformanceData;
  const { follow } = window.SolarOakOrologioTurno;
  const query = new URLSearchParams(location.search);
  const replay = window.SolarOakTempoFossano.playbackOf(query);
  const annualMode = replay || (!query.has('scenario') && !query.has('turn') && query.get('vista') !== 'turno');
  const trace = query.get('live') === '1' && query.get('scenario') ? query.get('turn') : null;
  const followsCabina = Boolean(trace && follow(trace));
  const el = id => document.getElementById(id);
  const put = (id, value) => { el(id).textContent = value; };
  const esc = value => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const one = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const three = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const integer = new Intl.NumberFormat('it-IT');
  const energy = kwh => one.format(kwh) + ' kWh';
  const mwh = kwh => three.format(kwh / 1000) + ' MWh';
  const ratio = value => value == null ? '—' : one.format(value * 100) + '%';
  const nav = [...document.querySelectorAll('[data-page]')];
  const screens = [...document.querySelectorAll('[data-screen]')];
  const scope = [...document.querySelectorAll('[data-scope]')];
  let dataset, chosen, view, section = 'interventi', sessionTimer, followTimer, annualConnection, unmountAnnual;

  if (/^RESA-\d+$/.test(query.get('ticket') || '')) put('login-context', 'Accedi con il tuo profilo Solar OAK per aprire il ticket ' + query.get('ticket') + '.');

  function notice(message) {
    put('login-status', message);
    el('login-status').hidden = !message;
  }

  function showLogin(message, dropSession = true) {
    clearTimeout(sessionTimer);
    clearInterval(followTimer);
    unmountAnnual?.();
    annualConnection?.stop();
    unmountAnnual = annualConnection = null;
    if (dropSession) project.forgetSession();
    dataset = chosen = view = null;
    el('accesso').hidden = false;
    el('analisi').hidden = true;
    el('cliente-link').hidden = true;
    el('cabina-link').hidden = el('utenti-link').hidden = true;
    el('esci').hidden = true;
    el('exit-status').hidden = true;
    notice(message);
  }

  function showAccess(access) {
    const admin = access?.role === 'admin';
    el('cliente-link').hidden = el('utenti-link').hidden = !admin;
    el('cabina-link').hidden = !admin && access?.role !== 'operator';
  }

  function rememberSession(session) {
    project.rememberSession(session);
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(() => showLogin('Sessione scaduta. Entra di nuovo.'), Math.max(0, session.expires - Date.now()));
    el('accesso').hidden = true;
    el('esci').hidden = false;
  }

  async function loadAnnual(session) {
    const { connect, calendarHref } = window.SolarOakAnno;
    async function read(params, signal) {
      const response = await fetch(project.endpoint + '?' + params, { headers: { Authorization: 'Bearer ' + session.token },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || 'Calendario di Performance non disponibile.'), { status: response.status });
      return data;
    }
    annualConnection = await connect(async (day, signal) => {
      const params = new URLSearchParams({ anno: '1' });
      if (replay) params.set('collaudo', replay);
      if (day) params.set('giorno', day);
      if (query.has('ticket')) params.set('ticket', query.get('ticket'));
      const data = await read(params, signal);
      showAccess(data.access);
      return data;
    }, replay ? null : query.get('giorno'), error => { if (error.status === 401 || error.status === 403) showLogin(error.message, error.status === 401); });
    rememberSession(session);
    const frame = annualConnection.frame();
    const proof = frame.calendar.replay ? '#scheda-verifica' : '';
    el('cliente-link').href = calendarHref('./portale-cliente.html', frame) + proof;
    el('cabina-link').href = calendarHref(el('cabina-link').href, frame) + proof;
    const period = replay ? null : (filters, signal) => read(new URLSearchParams({ periodo: '1', ...filters }), signal);
    unmountAnnual = window.SolarOakQuadriAnno.mount(el('anno-fossano'), annualConnection, true, period);
  }

  async function loadDataset(session) {
    if (annualMode) return loadAnnual(session);
    const scenario = query.get('scenario');
    const params = scenario ? '?' + new URLSearchParams({ scenario }) : '';
    const response = await fetch(project.endpoint + params, {
      headers: { Authorization: 'Bearer ' + session.token },
      signal: AbortSignal.timeout(12000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Dati di Performance temporaneamente non disponibili.'), { status: response.status });
    chosen = selection(data.dataset, query);
    dataset = data.dataset;
    rememberSession(session);
    showAccess(data.access);
    put('parco', 'Parco dimostrativo · ' + dataset.plant.name + ' · ' + dataset.plant.mwp + ' MWp');
    document.title = dataset.ticket.id + ' · Solar OAK Performance';
    el('scope-buttons').hidden = chosen.at === null;
    if (followsCabina) document.querySelector('[data-scope="cabina"]').textContent = 'Segui la Cabina';
    el('analisi').hidden = false;
    if (!updateLive()) render();
    clearInterval(followTimer);
    if (followsCabina) followTimer = setInterval(updateLive, 450);
  }

  el('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = el('entra');
    button.disabled = true;
    notice('');
    try {
      const session = await project.signInWithPassword(el('email').value, el('password').value);
      await loadDataset(session);
    } catch (error) {
      showLogin(error.name === 'AbortError' || error.name === 'TimeoutError' ? 'I dati non rispondono. Riprova.' : error.message);
    } finally {
      el('password').value = '';
      button.disabled = false;
    }
  });

  el('esci').addEventListener('click', async () => {
    const button = el('esci'), status = el('exit-status');
    if (button.disabled) return;
    button.disabled = true;
    status.hidden = true;
    try {
      await project.logout();
      showLogin('');
    } catch (error) {
      status.textContent = error.message;
      status.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  project.onLogout(() => showLogin('Sei uscito da un’altra scheda.'));

  function show(page) {
    section = page;
    for (const button of nav) {
      if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    for (const pane of screens) pane.hidden = pane.dataset.screen !== page;
    if (page === 'rendimento') drawProduction();
  }
  for (const button of nav) button.addEventListener('click', () => show(button.dataset.page));
  for (const button of document.querySelectorAll('[data-show]')) button.addEventListener('click', () => show(button.dataset.show));
  for (const button of scope) button.addEventListener('click', () => {
    chosen.mode = button.dataset.scope;
    if (!updateLive()) render();
  });

  function updateLive() {
    if (!followsCabina || chosen?.mode !== 'cabina') return false;
    const position = follow(trace);
    if (!position || (view?.at === position.at && chosen.turn === position.turn)) return false;
    chosen.at = position.at;
    chosen.turn = position.turn;
    render();
    return true;
  }

  function lossRows(totals) {
    return '<ul class="loss-list">' + categories.map(({ key, label }) => {
      const amount = totals.losses[key];
      return `<li><div><span>${label}</span><b>${energy(amount)}</b></div>
        <meter class="${key}" aria-label="${label}" min="0" max="${Math.max(1, totals.gap)}" value="${amount}"></meter></li>`;
    }).join('') + '</ul>';
  }

  function ledger(id, rows) {
    el(id).innerHTML = rows.map(([key, value]) => `<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('');
  }

  function render() {
    view = snapshot(dataset, chosen.mode === 'cabina' ? chosen.at : dataset.to);
    const following = followsCabina && chosen.mode === 'cabina';
    const portal = new URLSearchParams({ scenario: dataset.scenario, at: String(view.at) });
    if (chosen.turn) portal.set('turn', chosen.turn);
    if (following) portal.set('live', '1');
    el('cliente-link').href = './portale-cliente.html?' + portal;
    const { ticket } = dataset;
    const { totals, recovered, gain, before, after, status, verified } = view;
    const range = timeLabel(dataset.from, true) + ' → ' + timeLabel(view.at, true);
    const waiting = status?.status === 'Da verificare' ? 'In verifica' : 'In attesa';
    for (const button of scope) button.setAttribute('aria-pressed', String(chosen.mode === button.dataset.scope));
    put('turno', chosen.turn ? 'Turno ' + chosen.turn.split('-').at(-1) + ' della Cabina · ' + ticket.id
      : 'Turno di riferimento della Cabina · ' + ticket.id);
    put('active-time', (following ? 'Segue la Cabina' : moments[chosen.mode]) + ' · ' + range);
    put('kpi-expected', mwh(totals.expected));
    put('kpi-energy', mwh(totals.exported));
    put('kpi-gap', energy(totals.gap));
    put('kpi-recovery', recovered === null ? waiting : energy(recovered));
    put('kpi-recovery-note', verified ? 'Verifica sui filari trattati' : 'Esito a verifica conclusa');
    put('case-ref', ticket.id + ' · ' + ticket.mission + ' · Settore ' + ticket.sector);
    put('case-state', status?.status || 'In osservazione');
    put('case-reason', status?.reason || 'Acquisizione dei primi dati del turno.');
    put('proof-energy', recovered === null ? waiting : energy(recovered));
    put('proof-gain', gain === null ? '—' : (gain >= 0 ? '+' : '') + one.format(gain * 100) + ' p.p.');
    put('proof-context', verified
      ? 'Esito simulato sui filari trattati nei 30 minuti validi dopo la pulizia.'
      : 'L’esito si rende disponibile alla chiusura del confronto. Puoi consultare anche il turno completato.');
    el('comparison').innerHTML = [
      [ticket.treated.length + ' filari trattati', before?.treated, after?.treated],
      [ticket.control.length + ' filari di controllo', before?.control, after?.control],
    ].map(([label, start, end]) => `<tr><th scope="row">${label}</th><td>${ratio(start)}</td><td>${ratio(end)}</td></tr>`).join('');
    el('loss-mini').innerHTML = lossRows(totals);
    el('loss-full').innerHTML = lossRows(totals);
    put('loss-range', range);
    put('chart-range', range);
    put('quality-range', range);
    ledger('ledger', [['Energia attesa', mwh(totals.expected)], ['Energia immessa', mwh(totals.exported)], ['Scostamento totale', energy(totals.gap)]]);
    ledger('quality', [
      ['Origine', 'Motore della Cabina · simulazione'],
      ['Campioni fino all’istante selezionato', integer.format(view.samples.length)],
      ['Passo del modello', integer.format(dataset.step * 60) + ' s'],
      ['Irraggiamento all’ultimo campione', integer.format(view.last.irradiance) + ' W/m²'],
      ['Copertura del contatore', ratio(view.at > dataset.from ? totals.coveredMinutes / (view.at - dataset.from) : null)],
      ['Telemetria inverter assente', one.format(totals.missingInverterMinutes) + ' min'],
      ['Versione del motore', dataset.engineHash.slice(0, 10)],
      ...(chosen.turn ? [['Identificativo turno', chosen.turn]] : []),
    ]);
    put('quality-window', 'Campioni validi prima ' + one.format(view.last.beforeMinutes) + ' min, dopo ' + one.format(view.last.afterMinutes) + ' min.');
    el('eventi').innerHTML = view.events.filter(event => event.ticket === ticket.id).slice().reverse().map(event => `
      <li><time>${timeLabel(event.minute)}</time><div><strong>${esc(event.title)}</strong><p>${esc(event.detail)}</p></div></li>
    `).join('') || '<li>Eventi in attesa.</li>';
    el('rapporti').innerHTML = view.reports.map(report => `
      <div class="report"><span><b>${esc(report.unitId)}</b> · ${esc(report.missionId)}</span><small>${report.rows} filari · ${timeLabel(report.minute)}</small></div>
    `).join('') || '<p class="muted">Rapporti di pulizia in attesa.</p>';
    if (section === 'rendimento') drawProduction();
  }

  function drawProduction() {
    if (!view) return;
    const canvas = el('produzione');
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    const palette = getComputedStyle(canvas);
    const color = name => palette.getPropertyValue('--' + name).trim();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const x = minute => 42 + (minute - dataset.from) / Math.max(1, view.at - dataset.from) * (width - 56);
    const y = power => height - 26 - power / 5 * (height - 43);
    ctx.font = '11px system-ui';
    ctx.fillStyle = color('muted');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (let mw = 0; mw <= 5; mw++) {
      ctx.beginPath();
      ctx.moveTo(42, y(mw)); ctx.lineTo(width - 14, y(mw));
      ctx.lineWidth = 1; ctx.strokeStyle = color('line'); ctx.stroke();
      ctx.fillText(mw.toString(), 36, y(mw));
    }
    ctx.fillText('MW', 37, 8);
    ctx.textAlign = 'left';
    ctx.fillText(timeLabel(dataset.from), 42, height - 10);
    if (view.at > dataset.from) {
      ctx.textAlign = 'right';
      ctx.fillText(timeLabel(view.at), width - 14, height - 10);
    }
    for (const [key, stroke] of [['expected', color('blue')], ['exported', color('green')]]) {
      ctx.beginPath();
      let ongoing = false;
      for (const sample of view.samples) {
        const value = sample[key];
        if (value === null) { ongoing = false; continue; }
        if (ongoing) ctx.lineTo(x(sample.at), y(value));
        else ctx.moveTo(x(sample.at), y(value));
        ongoing = true;
      }
      ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke();
    }
  }

  window.addEventListener('resize', () => { if (section === 'rendimento') drawProduction(); });
  window.addEventListener('solaroak-tema', drawProduction);
  document.addEventListener('visibilitychange', updateLive);
  const enter = el('entra');
  const session = project.readSession();
  if (typeof session?.token === 'string' && session.expires > Date.now()) {
    loadDataset(session).catch(error => showLogin(error.message, error.status === 401)).finally(() => { enter.disabled = false; });
  } else {
    project.forgetSession();
    enter.disabled = false;
  }
})();
