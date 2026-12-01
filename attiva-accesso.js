(() => {
  const project = window.SolarOakPerformanceConfig;
  const el = id => document.getElementById(id);
  const parameters = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const type = parameters.get('type'), hash = parameters.get('token_hash');
  if (!['invite', 'recovery'].includes(type) || !/^[0-9a-f]{56,128}$/i.test(hash || '')) return;
  const form = el('activation-form'), button = el('activate');
  const password = el('new-password'), confirm = el('confirm-password');
  const site = 'demo-fossano-5mwp';
  const destinations = {
    admin: [['Cabina di Regia', '/cabina_di_regia?modalita=pilota'], ['Performance', '/performance'],
      ['Portale Cliente', '/portale-cliente'], ['Utenti e permessi', '/utenti']],
    operator: [['Cabina di Regia', '/cabina_di_regia?modalita=pilota'], ['Performance', '/performance']],
    analyst: [['Performance', '/performance']],
    client: [['Portale Cliente', '/portale-cliente']],
  };
  let session;

  const notice = message => {
    el('activation-status').textContent = message;
    el('activation-status').hidden = !message;
  };

  const send = (path, method, data, access) => fetch(project.authUrl + '/auth/v1/' + path, {
    method,
    headers: { apikey: project.publishableKey, 'Content-Type': 'application/json',
      ...(access ? { Authorization: 'Bearer ' + access.token } : {}) },
    body: JSON.stringify(data), cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000),
  });

  const askNewLink = () => {
    form.hidden = true;
    return new Error('Il link è scaduto o è già stato utilizzato. Chiedi un nuovo invito all’amministratore.');
  };

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    if (password.value !== confirm.value) {
      notice('Le due password devono coincidere.');
      confirm.focus();
      return;
    }
    button.disabled = true;
    notice('Attivazione in corso…');
    try {
      if (!session) {
        const response = await send('verify', 'POST', { type, token_hash: hash });
        const data = await response.json().catch(() => ({}));
        if (response.status >= 500 || response.status === 429) throw new Error('Verifica momentaneamente non disponibile. Riprova.');
        if (!response.ok || typeof data.access_token !== 'string') throw askNewLink();
        session = { token: data.access_token, expires: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
      }
      const saved = await send('user', 'PUT', { password: password.value }, session);
      if (saved.status === 401 || saved.status === 403) throw askNewLink();
      if (!saved.ok) throw new Error('Password non salvata. Scegli una combinazione più robusta o riprova tra poco.');

      form.hidden = true;
      el('activation-context').textContent = 'Password impostata.';
      const access = await project.authenticatedPost('/rest/v1/rpc/fossano_accesso', { p_site: site }, session);
      const available = access?.site === site && destinations[access.role];
      if (!available) {
        notice('Chiedi all’amministratore di verificare la tua abilitazione.');
        return;
      }
      project.rememberSession(session);
      el('activation-context').textContent = 'Il tuo account Solar OAK è attivo.';
      const nav = el('destinations');
      for (const [label, href] of available) {
        const link = document.createElement('a');
        link.textContent = label;
        link.href = href;
        nav.append(link);
      }
      nav.hidden = false;
      notice('');
    } catch (error) {
      notice(error.name === 'TimeoutError' || error instanceof TypeError
        ? 'Connessione interrotta. Riprova oppure accedi con la password scelta.' : error.message);
    } finally {
      password.value = confirm.value = '';
      if (form.hidden) session = null;
      button.disabled = false;
    }
  });

  el('activation-context').textContent = 'Scegli una password di almeno 12 caratteri per usare le piattaforme abilitate.';
  form.hidden = false;
  button.disabled = false;
})();
