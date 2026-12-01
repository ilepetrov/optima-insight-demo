(() => {
  const categories = { meteo: 'Sospensione meteo', dati: 'Dato mancante', guasto: 'Guasto inverter',
    incompleto: 'Intervento incompleto', lavoro: 'Intervento aperto' };

  function mount(panel, requestHandover) {
    const { esc, when } = window.SolarOakAnno;
    const get = id => panel.querySelector('#' + id);
    const form = get('handover-form'), note = get('handover-note'), status = get('handover-feedback');
    const save = get('handover-save'), retry = get('handover-retry'), history = get('handover-history');
    let timer, pending, draft, shownCases, shownHistory, active = false;

    function caseList(cases, link) {
      return cases.map(item => {
        const url = new URL(location.href);
        url.searchParams.set('ticket', item.ticket);
        url.hash = url.searchParams.get('collaudo') === 'cl06-vento' ? '#scheda-verifica' : '#gestione-ticket';
        return `<li><strong>${esc(item.id)} · Settore ${esc(item.sector)}</strong>
          <span class="flag ${item.kind === 'lavoro' ? '' : 'warn'}">${esc(categories[item.kind])}</span>
          <p>${esc(item.detail)}</p>
          <dl><div><dt>Referente</dt><dd>${esc(item.owner || 'Da assegnare')}</dd></div>
          <div><dt>Prossima azione</dt><dd>${esc(item.nextAction)}</dd></div></dl>
          ${link && item.ticket ? `<a class="scheda-link plan-control" href="${esc(url.href)}">Apri ${esc(item.ticket)}</a>` : ''}</li>`;
      }).join('');
    }

    function feedback(message) {
      status.textContent = message;
      status.hidden = !message;
    }

    function paint(data) {
      const context = data.scope === 'cl06-vento' ? 'CL-06 con raffica' : 'turno simulato';
      get('handover-sample').textContent = 'Campione ' + when(new Date(data.current.at)) + ' · ' + context;
      const signatureCases = JSON.stringify(data.current.cases);
      if (shownCases !== signatureCases) {
        shownCases = signatureCases;
        get('handover-current').innerHTML = caseList(data.current.cases, true);
        get('handover-empty').hidden = Boolean(data.current.cases.length);
      }
      form.hidden = false;
      const signature = JSON.stringify(data.handover);
      if (signature === shownHistory) return;
      shownHistory = signature;
      const open = new Set([...history.querySelectorAll('details[open]')].map(detail => detail.dataset.entry));
      history.innerHTML = data.handover.map(entry => `<li class="handover-entry">
        <header><strong>${esc(entry.author)}</strong> <time datetime="${esc(entry.recordedAt)}">${esc(when(new Date(entry.recordedAt)))} · ora reale</time></header>
        <p class="handover-note">${esc(entry.note)}</p>
        <details data-entry="${esc(entry.id)}"${open.has(String(entry.id)) ? ' open' : ''}><summary>${entry.cases.length} ${entry.cases.length === 1 ? 'caso consegnato' : 'casi consegnati'} · ${esc(when(new Date(entry.simulatedAt)))} simulata</summary>
          ${entry.cases.length ? `<ul class="handover-cases">${caseList(entry.cases, false)}</ul>` : '<p>Nessun caso aperto al passaggio.</p>'}
        </details>
        ${entry.seenBy.length ? `<p class="handover-receipts">Presa visione di ${entry.seenBy.map(person =>
          esc(person.name) + ' · ' + esc(when(new Date(person.at)))).join(' · ')}</p>` : '<p class="handover-receipts">In attesa di presa visione.</p>'}
        ${entry.canAcknowledge ? `<button class="subtle plan-control" data-handover-ack="${esc(entry.id)}" type="button">Conferma presa visione</button>` : ''}
      </li>`).join('');
      get('handover-history-empty').hidden = Boolean(data.handover.length);
    }

    async function load(change) {
      if (pending) {
        if (!change || pending.change) return;
        pending.controller.abort();
      }
      const request = { controller: new AbortController(), change };
      pending = request;
      retry.hidden = true;
      if (change) {
        save.disabled = true;
        feedback('Salvataggio in corso…');
      } else if (shownHistory === undefined) feedback('Caricamento delle consegne…');
      try {
        const data = await requestHandover(change, request.controller.signal);
        if (pending !== request) return;
        paint(data);
        if (change?.action === 'record') {
          note.value = '';
          draft = null;
          feedback('Consegna registrata.');
        } else if (change) feedback('Presa visione registrata.');
        else if (status.textContent !== 'Consegna registrata.' && status.textContent !== 'Presa visione registrata.') feedback('');
      } catch (error) {
        if (pending !== request) return;
        feedback(error.message);
        retry.hidden = false;
      } finally {
        if (pending === request) {
          pending = null;
          save.disabled = false;
        }
      }
    }

    retry.addEventListener('click', () => { void load(); });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const value = note.value.trim();
      if (!value) { feedback('Scrivi una nota per il collega che subentra.'); return; }
      if (draft?.note !== value) draft = { action: 'record', note: value, requestId: crypto.randomUUID() };
      void load(draft);
    });
    history.addEventListener('click', event => {
      const button = event.target.closest('[data-handover-ack]');
      if (button) void load({ action: 'ack', entry: Number(button.dataset.handoverAck) });
    });

    return {
      show(visible) {
        if (active === visible) return;
        active = visible;
        clearInterval(timer);
        if (!active) return;
        void load();
        timer = setInterval(load, 15000);
      },
      destroy() { clearInterval(timer); pending?.controller.abort(); pending = null; },
    };
  }
  window.SolarOakCabinaConsegne = { mount };
})();
