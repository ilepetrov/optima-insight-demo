(() => {
  const endpoint = '/.netlify/functions/portale-cliente';
  const project = window.SolarOakPerformanceConfig;
  const { timeLabel, customerSnapshot } = window.SolarOakPerformanceData;
  const { follow } = window.SolarOakOrologioTurno;
  const params = new URLSearchParams(location.search);
  const replay = window.SolarOakTempoFossano.playbackOf(params);
  const annualMode = replay || (!params.has('scenario') && !params.has('turn') && params.get('vista') !== 'turno');
  const query = new URLSearchParams([...params].filter(([key]) => ['scenario', 'turn', 'at', 'live'].includes(key)));
  const el = id => document.getElementById(id);
  const put = (id, value) => { el(id).textContent = value; };
  const esc = value => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const one = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const three = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  let view, timeline, followTimer, annualConnection, unmountAnnual, annualGeneration = 0;
  const logoutKey = 'solar-oak:portale:uscita';

  function access(message = '') {
    annualGeneration++;
    clearInterval(followTimer);
    unmountAnnual?.();
    annualConnection?.stop();
    unmountAnnual = annualConnection = null;
    view = timeline = null;
    el('caricamento').hidden = true;
    el('parco').hidden = true;
    el('esci').hidden = true;
    el('utenti-link').hidden = true;
    el('accesso').hidden = false;
    el('portal-notice').hidden = true;
    put('login-status', message);
    el('login-status').hidden = !message;
  }

  async function request(path = '', body, token, signal) {
    const headers = {};
    const timeout = AbortSignal.timeout(12000);
    const options = { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) {
      headers['Content-Type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(endpoint + path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Portale temporaneamente non disponibile. Riprova.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function loadAnnual() {
    const active = ++annualGeneration;
    const connection = await window.SolarOakAnno.connect(async (day, signal) => {
      const selection = new URLSearchParams({ anno: '1' });
      if (replay) selection.set('collaudo', replay);
      if (day) selection.set('giorno', day);
      if (params.has('ticket')) selection.set('ticket', params.get('ticket'));
      const data = await request('?' + selection, undefined, undefined, signal);
      el('utenti-link').hidden = data.canManageUsers !== true;
      return data;
    }, replay ? null : params.get('giorno'), error => { if (error.status === 401 || error.status === 403) fail(error); });
    if (annualGeneration !== active) { connection.stop(); return; }
    annualConnection = connection;
    el('caricamento').hidden = true;
    el('accesso').hidden = true;
    el('esci').hidden = false;
    el('portal-notice').hidden = true;
    const period = replay ? null : (filters, signal) => request('?' + new URLSearchParams({ periodo: '1', ...filters }), undefined, undefined, signal);
    unmountAnnual = window.SolarOakQuadriAnno.mount(el('anno-fossano'), annualConnection, false, period);
  }

  async function load() {
    if (annualMode) return loadAnnual();
    clearInterval(followTimer);
    const live = livePosition();
    const requestQuery = new URLSearchParams(query);
    if (!live) requestQuery.delete('live');
    const data = await request(requestQuery.size ? '?' + requestQuery : '');
    timeline = live ? data : null;
    view = live ? null : data;
    el('caricamento').hidden = true;
    el('accesso').hidden = true;
    el('parco').hidden = false;
    el('esci').hidden = false;
    el('portal-notice').hidden = true;
    if (timeline) {
      updateLive();
      followTimer = setInterval(updateLive, 450);
    } else render();
  }

  function livePosition() {
    return query.get('live') === '1' ? follow(query.get('turn')) : null;
  }

  function updateLive() {
    if (!timeline) return;
    const position = livePosition();
    if (!position || (view?.period.at === position.at && view.turn === position.turn)) return;
    view = customerSnapshot(timeline, position);
    render();
  }

  function render() {
    const { site, period, production, recovery, intervention } = view;
    const label = timeLabel(period.from) + ' → ' + timeLabel(period.at);
    put('site-title', site.name);
    put('site-label', 'Parco dimostrativo · ' + site.mwp + ' MWp');
    put('period', (view.turn ? 'Turno ' + view.turn.split('-').at(-1) : 'Turno di riferimento') + ' · ' + label);
    put('active-time', (timeline ? 'Segue la Cabina · ' : 'Dati fino alle ') + timeLabel(period.at, true));
    el('turno-completo').hidden = period.at === period.to;
    put('energia-kpi', production.mwh === null ? 'Dato assente' : three.format(production.mwh) + ' MWh');
    put('lavori-kpi', intervention?.status === 'Completata' ? '1' : '0');
    put('lavori-note', intervention ? intervention.status + ' · settore ' + intervention.sector : 'Dati degli interventi del turno');
    put('recupero-kpi', recovery.kwh === null ? recovery.status : one.format(recovery.kwh) + ' kWh');
    put('recupero-note', recovery.kwh === null ? 'Dati della verifica in aggiornamento' : 'Finestra di verifica dopo la pulizia');
    el('lavori').innerHTML = intervention ? `
      <div class="work-header"><b>${esc(intervention.title)}</b><span class="state">${esc(intervention.status)}</span></div>
      <p class="muted">Settore ${esc(intervention.sector)} · ${intervention.rows} filari
        ${intervention.completedAt === null ? 'previsti' : 'trattati'} · ${esc(intervention.id)}</p>
      ${intervention.completedAt === null ? '' : '<p class="work-date">Completata alle ' + timeLabel(intervention.completedAt) + '.</p>'}`
      : '<p class="muted">Interventi del periodo in attesa.</p>';
    put('recovery-state', recovery.status);
    put('recovery-kwh', recovery.kwh === null ? '—' : one.format(recovery.kwh) + ' kWh');
    put('recovery-pp', recovery.gainPp === null ? '—' : (recovery.gainPp >= 0 ? '+' : '') + one.format(recovery.gainPp) + ' p.p.');
    put('recovery-explanation', recovery.kwh === null ? 'Il risultato si aggiorna alla conclusione della verifica.'
      : recovery.minutes + ' minuti validi dopo la pulizia. Confronto tra ' + recovery.treated + ' filari trattati e ' + recovery.control + ' filari di controllo.');
    drawProduction();
  }

  function drawProduction() {
    if (!view) return;
    const canvas = el('produzione');
    el('data-missing').hidden = view.production.mwh !== null;
    canvas.hidden = view.production.mwh === null;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    const palette = getComputedStyle(canvas);
    const color = name => palette.getPropertyValue('--' + name).trim();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const { from, at } = view.period;
    const x = minute => 37 + (minute - from) / Math.max(1, at - from) * (width - 52);
    const y = mw => height - 26 - mw / view.site.mwp * (height - 42);
    ctx.fillStyle = color('muted'); ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
    ctx.textAlign = 'right'; ctx.strokeStyle = color('line');
    for (let mw = 0; mw <= view.site.mwp; mw++) {
      ctx.beginPath(); ctx.moveTo(37, y(mw)); ctx.lineTo(width - 15, y(mw)); ctx.stroke();
      ctx.fillText(String(mw), 31, y(mw));
    }
    ctx.fillText('MW', 32, 7);
    ctx.textAlign = 'left'; ctx.fillText(timeLabel(from), 37, height - 10);
    ctx.textAlign = 'right'; ctx.fillText(timeLabel(at), width - 15, height - 10);
    ctx.beginPath();
    let active = false;
    for (const point of view.production.series) {
      if (point.mw === null) { active = false; continue; }
      if (active) ctx.lineTo(x(point.at), y(point.mw));
      else ctx.moveTo(x(point.at), y(point.mw));
      active = true;
    }
    ctx.lineWidth = 2; ctx.strokeStyle = color('green'); ctx.stroke();
  }

  function fail(error) {
    if (error.status === 401) access();
    else access(error.name === 'TimeoutError' ? 'Il portale non risponde. Riprova.' : error.message);
  }

  const enter = el('account-entra');
  el('account-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (enter.disabled) return;
    enter.disabled = true;
    el('login-status').hidden = true;
    const password = el('account-password');
    try {
      const session = await project.signInWithPassword(el('account-email').value, password.value);
      await request('', { action: 'login-account' }, session.token);
      project.rememberSession(session);
      await load();
    } catch (error) {
      fail(error);
    } finally {
      password.value = '';
      enter.disabled = false;
    }
  });
  el('turno-completo').addEventListener('click', async () => {
    if (view?.turn) query.set('turn', view.turn);
    query.delete('at');
    query.delete('live');
    history.replaceState(null, '', location.pathname + (query.size ? '?' + query : ''));
    await load().catch(fail);
  });
  el('esci').addEventListener('click', async () => {
    try {
      await request('', { action: 'logout' });
      project.forgetSession();
      try { localStorage.setItem(logoutKey, String(Date.now())); } catch { /* il server invalida comunque la sessione */ }
      location.reload();
    } catch {
      put('portal-notice', 'Uscita temporaneamente non disponibile. Riprova.');
      el('portal-notice').hidden = false;
    }
  });
  addEventListener('resize', drawProduction);
  addEventListener('solaroak-tema', drawProduction);
  addEventListener('storage', event => { if (event.key === logoutKey) access(); });
  addEventListener('pageshow', event => {
    if (event.persisted) {
      if (annualConnection) annualConnection.refresh();
      else load().catch(fail);
    }
  });
  document.addEventListener('visibilitychange', updateLive);
  async function resume() {
    const session = project.readSession();
    if (session) await request('', { action: 'login-account' }, session.token);
    await load();
  }
  resume().catch(fail).finally(() => { enter.disabled = false; });
})();
