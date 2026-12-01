(() => {
  const { esc, when } = window.SolarOakAnno;
  const range = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short',
  });
  const decimal = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
  const windowLabel = slot => range.formatRange(new Date(slot.startsAt), new Date(slot.endsAt));

  function mount(panel, source, updateHistory) {
    const el = id => panel.querySelector('#plan-' + id);
    const form = el('form'), select = el('slot'), reason = el('reason'), save = el('save');
    const retry = el('retry');
    let ticket, mine, data, request, draft, seen;

    function feedback(message) {
      el('feedback').textContent = message;
      el('feedback').hidden = !message;
    }

    function paint(result) {
      const revision = data?.current?.revision;
      if (revision !== result.current?.revision) draft = null;
      if (!data || revision !== result.current?.revision) updateHistory(result.history);
      data = result;
      const { current, options, locked, sector, rows } = result;
      const first = options[0];
      el('summary').hidden = !sector;
      el('sector').textContent = sector ? 'Settore ' + sector + ' · ' + rows + ' filari' : '';
      el('proposal').hidden = !first || Boolean(current);
      el('suggested').textContent = first ? windowLabel(first) : '';
      el('booking').hidden = !current;
      el('current').textContent = current ? windowLabel(current) : '';
      const detail = locked ? 'La fase di pianificazione è terminata. Consulta la scheda di verifica per l’esecuzione.'
        : !first ? (current ? 'La finestra salvata è l’unica disponibile.' : 'Nessuna finestra idonea disponibile nel turno.')
          : !mine ? 'Prendi in carico il ticket per salvare una decisione.' : '';
      el('detail').textContent = detail;
      el('detail').hidden = !detail;
      form.hidden = !result.canEdit;
      save.textContent = current ? 'Riprogramma intervento' : 'Approva finestra';
      const selected = Number(select.value);
      const optionsKey = options.map(slot => slot.id).join(',');
      if (select.dataset.options !== optionsKey) {
        select.replaceChildren(...options.map(slot => new Option(
          windowLabel(slot) + ' · raffica ' + decimal.format(slot.gust) + ' m/s', String(slot.id)
        )));
        if (options.some(slot => slot.id === selected)) select.value = String(selected);
        select.dataset.options = optionsKey;
      }
    }

    async function read(change, quiet = false) {
      if (!ticket || request) return;
      const controller = new AbortController();
      request = controller;
      save.disabled = true;
      retry.hidden = true;
      if (!quiet) feedback(change ? 'Salvataggio della finestra…' : 'Ricerca finestre…');
      try {
        const result = await source.plan(ticket, change, controller.signal);
        if (request !== controller) return;
        paint(result);
        if (change) {
          reason.value = '';
          draft = null;
          feedback(change.action === 'approve' ? 'Finestra salvata nel calendario.' : 'Intervento riprogrammato.');
          void source.refresh();
        } else if (!quiet) feedback('');
      } catch (error) {
        if (request !== controller) return;
        if (change && error.status === 409) {
          try {
            const result = await source.plan(ticket, null, controller.signal);
            if (request === controller) paint(result);
          } catch { /* Mantiene visibile il messaggio del conflitto. */ }
          if (request !== controller) return;
        }
        if (!quiet || !data) feedback(error.message);
        retry.hidden = Boolean(data);
      } finally {
        if (request === controller) {
          request = null;
          save.disabled = false;
        }
      }
    }

    function selectTicket(id, responsible) {
      const reload = id !== ticket || responsible !== mine;
      if (reload) {
        request?.abort();
        request = null;
      }
      if (id !== ticket) {
        data = draft = null;
        form.reset();
        form.hidden = el('summary').hidden = el('detail').hidden = retry.hidden = true;
        feedback('');
        updateHistory([]);
      }
      ticket = id;
      mine = responsible;
      panel.hidden = !ticket;
      if (reload && ticket) void read();
    }

    retry.addEventListener('click', () => { void read(); });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (request || !data?.canEdit) return;
      const slotId = Number(select.value), message = reason.value.trim();
      if (!slotId || !message) {
        feedback('Seleziona una finestra e inserisci il motivo della decisione.');
        return;
      }
      const revision = data.current?.revision ?? null;
      if (draft?.slotId !== slotId || draft.reason !== message || draft.revision !== revision) {
        draft = { action: revision === null ? 'approve' : 'reschedule', slotId, reason: message, revision, requestId: crypto.randomUUID() };
      }
      void read(draft);
    });

    return {
      select: selectTicket,
      sync(agenda) {
        if (agenda === seen) return;
        seen = agenda;
        if (ticket && data) void read(null, true);
      },
      close() { selectTicket(null, false); },
    };
  }

  function calendar(panel) {
    const list = panel.querySelector('#agenda-list');
    const message = panel.querySelector('#agenda-message');
    let seen = Symbol();
    return view => {
      const orders = view.payload.agenda;
      if (orders !== seen) {
        seen = orders;
        message.textContent = !orders ? 'Calendario temporaneamente non disponibile.'
          : orders.length ? '' : 'Nessuna pulizia in calendario. Apri un ticket di pulizia e approva una finestra per aggiungerla qui.';
        list.innerHTML = (orders || []).map(order => {
          const url = new URL(location.href);
          url.searchParams.set('ticket', order.ticket);
          url.hash = '#gestione-ticket';
          return '<li><div><strong>' + esc(order.mission) + ' · Settore ' + esc(order.sector) + '</strong>'
            + '<p>RoboClean 01 e 02 · ' + esc(order.rows) + ' filari</p></div>'
            + '<div><time datetime="' + esc(order.startsAt) + '">' + esc(windowLabel(order)) + '</time>'
            + '<p class="agenda-state" data-start="' + Date.parse(order.startsAt) + '" data-end="' + Date.parse(order.endsAt) + '"></p>'
            + '<p>' + esc(order.reason) + '</p><small>Approvata da ' + esc(order.author) + ' · ' + esc(when(new Date(order.at))) + ' (ora reale)</small></div>'
            + '<a class="scheda-link plan-control" href="' + esc(url.href) + '">Apri ticket ' + esc(order.ticket) + '</a></li>';
        }).join('');
      }
      for (const status of list.querySelectorAll('.agenda-state')) {
        const label = view.liveAt >= Number(status.dataset.end) ? 'Finestra trascorsa'
          : view.liveAt >= Number(status.dataset.start) ? 'Finestra in corso' : 'Pianificata';
        if (status.textContent !== label) status.textContent = label;
      }
    };
  }

  window.SolarOakCabinaPiano = { mount, calendar, windowLabel };
})();
