(() => {
  function mount(panel, source, redraw) {
    const el = id => panel.querySelector('#' + id);
    const title = el('work-title');
    const claim = el('work-claim');
    const form = el('work-form');
    const note = el('work-note');
    const next = el('work-next-input');
    const save = el('work-save');
    const retry = el('work-retry');
    const { when } = window.SolarOakAnno;
    let selected, record, request, draft, seen, plans = [];
    const planning = window.SolarOakCabinaPiano.mount(el('ticket-plan'), source, decisions => {
      plans = decisions;
      showHistory();
    });

    function notice(message) {
      const feedback = el('work-feedback');
      feedback.textContent = message;
      feedback.hidden = !message;
    }

    function showHistory() {
      const history = [...(record?.history || []), ...plans].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      const list = el('work-entries');
      list.replaceChildren(...history.map(entry => {
        const item = document.createElement('li');
        const time = document.createElement('time');
        time.dateTime = entry.at;
        time.textContent = when(new Date(entry.at));
        const text = document.createElement('strong');
        const action = {
          claim: ' ha preso in carico il ticket', note: ' ha aggiornato il ticket',
          approve: ' ha approvato la finestra', reschedule: ' ha riprogrammato la finestra',
        }[entry.kind];
        text.textContent = entry.author + action;
        item.append(time, text);
        if (entry.kind === 'note') {
          const detail = document.createElement('p');
          detail.textContent = entry.note;
          const action = document.createElement('p');
          action.textContent = 'Prossima azione · ' + entry.nextAction;
          item.append(detail, action);
        } else if (entry.kind === 'approve' || entry.kind === 'reschedule') {
          const slot = document.createElement('p');
          slot.textContent = window.SolarOakCabinaPiano.windowLabel(entry) + ' · turno simulato';
          const reason = document.createElement('p');
          reason.textContent = entry.reason;
          item.append(slot, reason);
        }
        return item;
      }));
      el('work-history').hidden = !history.length;
    }

    function paint(data) {
      record = data;
      el('work-owner').textContent = data.owner || 'Da prendere in carico';
      el('work-updated').textContent = data.updatedAt ? when(new Date(data.updatedAt)) : 'In attesa';
      el('work-next').textContent = data.nextAction || 'Da definire';
      el('work-summary').hidden = false;
      claim.hidden = Boolean(data.owner);
      form.hidden = !data.mine;
      const proof = el('work-proof');
      proof.hidden = !data.mission;
      if (data.mission) {
        const url = new URL(location.href);
        url.hash = '#scheda-verifica';
        proof.href = url.href;
      }
      planning.select(data.mission ? selected : null, data.mine);
      showHistory();
    }

    async function load(change, quiet = false) {
      if (!selected || request) return;
      const controller = new AbortController();
      request = controller;
      const ticket = selected;
      claim.disabled = save.disabled = true;
      retry.hidden = true;
      if (!quiet) notice(change ? 'Salvataggio in corso…' : 'Caricamento del ticket…');
      try {
        const data = await source.request(ticket, change, controller.signal);
        if (request !== controller) return;
        paint(data);
        if (change?.action === 'note') {
          note.value = next.value = '';
          draft = null;
        }
        notice(change?.action === 'claim' ? 'Ticket preso in carico.'
          : change ? 'Nota e prossima azione salvate.' : '');
        if (change) void source.refresh();
      } catch (error) {
        if (request !== controller) return;
        if (change && error.status === 409) {
          try {
            const data = await source.request(ticket, null, controller.signal);
            if (request === controller) paint(data);
          } catch { /* il messaggio della modifica spiega il conflitto */ }
          if (request !== controller) return;
        }
        notice(error.message);
        retry.hidden = Boolean(record);
      } finally {
        if (request === controller) {
          request = null;
          claim.disabled = save.disabled = false;
        }
      }
    }

    function select(id) {
      if (selected !== id) {
        request?.abort();
        request = record = draft = null;
        planning.close();
        selected = id;
        form.reset();
        el('work-summary').hidden = el('work-history').hidden = el('work-proof').hidden = claim.hidden = form.hidden = true;
      }
      const url = new URL(location.href);
      url.searchParams.set('ticket', id);
      url.hash = '#gestione-ticket';
      history.replaceState(null, '', url.href);
      panel.hidden = false;
      title.textContent = 'Gestione ticket ' + id;
      title.focus();
      redraw();
      void load();
    }

    el('work-close').addEventListener('click', () => {
      const last = selected;
      request?.abort();
      request = selected = record = draft = null;
      planning.close();
      panel.hidden = true;
      const url = new URL(location.href);
      url.searchParams.delete('ticket');
      url.hash = '#triage';
      history.replaceState(null, '', url.href);
      redraw();
      panel.parentElement.querySelector('[data-work-ticket="' + CSS.escape(last) + '"]')?.focus();
    });
    retry.addEventListener('click', () => { void load(); });
    claim.addEventListener('click', () => { void load({ action: 'claim' }); });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (request || !record?.mine) return;
      const text = note.value.trim(), action = next.value.trim();
      if (!text || !action) {
        notice('Inserisci una nota e la prossima azione.');
        return;
      }
      if (draft?.note !== text || draft.next !== action) {
        draft = { action: 'note', note: text, next: action, requestId: crypto.randomUUID() };
      }
      void load(draft);
    });

    return {
      get selected() { return selected; },
      select,
      sync(states, agenda) {
        planning.sync(agenda);
        if (states === seen) return;
        seen = states;
        const remote = states?.[selected];
        if (record && remote?.updatedAt && remote.updatedAt !== record.updatedAt) void load(null, true);
      },
      destroy() { request?.abort(); request = null; planning.close(); },
    };
  }
  window.SolarOakCabinaTicket = { mount };
})();
