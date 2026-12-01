(() => {
  const project = window.SolarOakPerformanceConfig;
  const el = id => document.getElementById(id);
  const endpoint = '/rest/v1/rpc/fossano_utenti';
  const labels = {
    admin: ['Amministratore', 'Gestisce le persone e accede a Cabina, Performance e Portale di Fossano.'],
    operator: ['Operatore', 'Accede alla Cabina dell’area pilota e a Performance.'],
    analyst: ['Analista', 'Consulta la produzione, le perdite e le verifiche in Performance.'],
    client: ['Cliente', 'Consulta il proprio impianto nel Portale Cliente.'],
  };
  let session, snapshot, selected, expiry;
  const role = el('member-role');
  const memberForm = el('member-form');
  const login = el('admin-enter');

  function notice(id, message) {
    el(id).textContent = message;
    el(id).hidden = !message;
  }

  function clearLink() {
    el('invite-link').value = '';
    el('invite-result').hidden = true;
  }

  function showLogin(message = '') {
    clearTimeout(expiry);
    session = snapshot = selected = null;
    el('member-list').replaceChildren();
    memberForm.reset();
    clearLink();
    el('admin-area').hidden = el('admin-exit').hidden = true;
    el('admin-login').hidden = false;
    notice('admin-login-status', message);
  }

  const rpc = (action, params, user = session) =>
    project.authenticatedPost(endpoint, { p_action: action, ...params }, user);

  function editable(member) {
    return !member.primary && (snapshot.primary || member.role !== 'admin');
  }

  function renderList() {
    const rows = snapshot.members.map(member => {
      const row = document.createElement('tr');
      const person = row.insertCell();
      if (editable(member)) {
        const button = document.createElement('button');
        button.className = 'people-member';
        button.type = 'button';
        button.textContent = member.name;
        button.setAttribute('aria-pressed', String(selected?.id === member.id));
        button.addEventListener('click', () => edit(member.id, true));
        person.append(button);
      } else {
        const name = document.createElement('strong');
        name.textContent = member.name;
        person.append(name);
      }
      const email = document.createElement('small');
      email.textContent = member.email;
      person.append(email);
      row.insertCell().textContent = member.primary ? 'Amministratore principale' : labels[member.role][0];
      const state = row.insertCell();
      state.className = 'people-state';
      state.dataset.state = !member.active ? 'suspended' : member.activated ? 'active' : 'pending';
      state.textContent = { suspended: 'Sospeso', active: 'Attivo', pending: 'In attesa' }[state.dataset.state];
      return row;
    });
    el('member-list').replaceChildren(...rows);
  }

  function edit(id = '', focus = false) {
    selected = snapshot.members.find(member => member.id === id && editable(member)) || null;
    memberForm.reset();
    clearLink();
    notice('admin-feedback', '');
    el('editor-heading').textContent = selected ? 'Modifica accesso' : 'Aggiungi persona';
    el('save-member').textContent = selected ? 'Salva accesso' : 'Crea accesso';
    el('member-name').value = selected?.name || '';
    el('member-email').value = selected?.email || '';
    el('member-email').readOnly = Boolean(selected);
    role.value = selected?.role || '';
    el('role-detail').textContent = labels[role.value]?.[1] || '';
    el('member-active').checked = selected?.active ?? true;
    el('active-row').hidden = !selected;
    el('invite-area').hidden = !selected?.active || selected.activated;
    renderList();
    if (focus) el('member-name').focus({ preventScroll: false });
  }

  function authError(error) {
    if (error.status === 401) project.forgetSession();
    if (error.status === 401 || error.status === 403) showLogin(error.message);
    else notice('admin-feedback', error.message);
  }

  async function open(user) {
    snapshot = await rpc('list', {}, user);
    session = user;
    project.rememberSession(user);
    clearTimeout(expiry);
    expiry = setTimeout(() => {
      project.forgetSession();
      showLogin('Sessione scaduta. Accedi di nuovo.');
    }, Math.max(0, user.expires - Date.now()));
    const adminOption = role.querySelector('[value="admin"]');
    adminOption.disabled = adminOption.hidden = !snapshot.primary;
    el('admin-login').hidden = true;
    el('admin-area').hidden = el('admin-exit').hidden = false;
    edit();
  }

  el('admin-login-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (login.disabled) return;
    login.disabled = true;
    notice('admin-login-status', 'Verifica dell’accesso…');
    try {
      await open(await project.signInWithPassword(el('admin-email').value, el('admin-password').value));
    } catch (error) {
      showLogin(error.message);
    } finally {
      el('admin-password').value = '';
      login.disabled = false;
    }
  });

  el('admin-exit').addEventListener('click', async () => {
    const button = el('admin-exit');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await project.logout();
      showLogin();
    } catch (error) {
      notice('admin-feedback', error.message);
    } finally {
      button.disabled = false;
    }
  });
  project.onLogout(() => showLogin('Sei uscito da un’altra scheda.'));
  el('new-person').addEventListener('click', () => edit('', true));
  role.addEventListener('change', () => { el('role-detail').textContent = labels[role.value]?.[1] || ''; });

  memberForm.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = el('save-member');
    if (submit.disabled || !session) return;
    const user = session;
    const member = selected;
    const values = { p_name: el('member-name').value, p_role: role.value };
    const params = member
      ? { ...values, p_member: member.id, p_active: el('member-active').checked }
      : { ...values, p_email: el('member-email').value };
    submit.disabled = true;
    notice('admin-feedback', 'Salvataggio…');
    try {
      const saved = await rpc(member ? 'update' : 'add', params, user);
      if (session !== user) return;
      try {
        snapshot = await rpc('list', {}, user);
        if (session !== user) return;
        edit(saved.id);
        notice('admin-feedback', member ? 'Permessi aggiornati.'
          : saved.activated ? 'Account abilitato. La persona può già accedere.'
          : 'Accesso creato. Genera il link per completare l’invito.');
      } catch (error) {
        if (error.status === 401 || error.status === 403) throw error;
        notice('admin-feedback', 'Accesso salvato. Ricarica la pagina per aggiornare l’elenco.');
      }
    } catch (error) {
      if (session === user) authError(error);
    } finally { submit.disabled = false; }
  });

  el('generate-invite').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (button.disabled || !session || !selected?.active || selected.activated) return;
    const user = session, member = selected;
    clearLink();
    notice('admin-feedback', 'Generazione del link…');
    button.disabled = true;
    try {
      const { link } = await project.authenticatedPost('/functions/v1/fossano-inviti', { member: member.id }, user);
      if (session !== user || selected?.id !== member.id) return;
      const url = new URL(link);
      if (url.origin !== location.origin || url.pathname !== '/attiva-accesso') throw new Error('Link di attivazione non disponibile.');
      el('invite-link').value = url.href;
      el('invite-result').hidden = false;
      notice('admin-feedback', 'Link pronto. Condividilo con la persona invitata.');
    } catch (error) {
      if (session === user && selected?.id === member.id) authError(error);
    } finally { button.disabled = false; }
  });

  el('copy-invite').addEventListener('click', async () => {
    const field = el('invite-link');
    try {
      await navigator.clipboard.writeText(field.value);
      notice('admin-feedback', 'Link copiato.');
    } catch {
      field.focus();
      field.select();
      notice('admin-feedback', 'Il link è selezionato. Copialo per condividerlo.');
    }
  });

  const saved = project.readSession();
  if (saved) {
    notice('admin-login-status', 'Verifica dell’accesso…');
    open(saved).catch(error => {
      if (error.status === 401) project.forgetSession();
      showLogin(error.message);
    }).finally(() => { login.disabled = false; });
  } else login.disabled = false;
})();
