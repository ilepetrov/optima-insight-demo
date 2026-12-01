(() => {
  const hours = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });
  const euros = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
  const outcomes = { confermato: 'Confermata', sotto_soglia: 'Sotto soglia', in_attesa: 'In attesa' };

  function mount(panel, request) {
    const { esc, when, kwh } = window.SolarOakAnno;
    const el = id => panel.querySelector('#trial-' + id);
    const form = el('form'), rate = el('rate'), history = el('history');
    const save = el('save'), current = el('current'), more = el('more'), retry = el('retry'), feedback = el('feedback');
    let model, nextBefore, pending, attempt, draft;
    const rateCents = () => rate.value === '' || !rate.validity.valid ? null : Math.round(rate.valueAsNumber * 100);
    const labelAt = at => when(new Date(at));
    const cost = (cents, minutes) => cents === null ? 'Da definire' : euros.format(Math.round(cents * minutes / 60) / 100);

    function message(text, state = '') {
      feedback.textContent = text;
      feedback.hidden = !text;
      feedback.dataset.state = state;
    }

    function paintMetrics() {
      const row = (label, values) => '<tr><th scope="row">' + esc(label) + '</th>'
        + values.map(value => '<td>' + esc(value) + '</td>').join('') + '</tr>';
      const metric = (label, value) => row(label, model.variants.map(value));
      const cents = rateCents();
      el('metrics').innerHTML = [
        metric('Energia immessa nel periodo', variant => kwh(variant.exportedWh)),
        metric('Ore di pulizia dei robot', variant => hours.format(variant.robotMinutes / 60) + ' h'),
        metric('Costo di pulizia', variant => cost(cents, variant.robotMinutes)),
        metric('Filari trattati', variant => variant.rows + ' / ' + model.plannedRows),
        metric('Energia recuperata durante la verifica', ({ proof }) => proof.recoveryWh === null ? 'In attesa' : kwh(proof.recoveryWh)),
        metric('Verifica', ({ proof }) => outcomes[proof.outcome] + ' · ' + proof.minutes + ' min validi'),
      ].join('');
    }

    function paintComparison(data) {
      model = data.model;
      const saved = data.selected;
      rate.value = saved?.rateCents == null ? '' : String(saved.rateCents / 100);
      current.hidden = !saved;
      el('context').textContent = 'Fossano · ' + model.mission + ' · Settore ' + model.sector + ' · Simulazione';
      el('period').textContent = 'Entrambe le strategie sono valutate dal ' + labelAt(model.from) + ' al ' + labelAt(model.until) + '.';
      const [a, b] = model.variants;
      const difference = a.exportedWh - b.exportedWh;
      el('verdict').textContent = difference === 0 ? 'Le due strategie immettono la stessa energia nel periodo confrontato.'
        : 'La strategia «' + (difference > 0 ? a.strategy : b.strategy) + '» immette ' + kwh(Math.abs(difference)) + ' in più nel periodo confrontato.';
      el('head').innerHTML = '<tr><th scope="col">Indicatore</th>' + model.variants.map(variant =>
        '<th scope="col">' + esc(variant.strategy) + '<time datetime="' + new Date(variant.startsAt).toISOString()
          + '">' + esc(labelAt(variant.startsAt)) + '</time></th>').join('') + '</tr>';
      el('method').innerHTML = [
        ['Meteo ' + model.weather.year, model.weather.radiation + ' · ' + model.weather.rain],
        ['Tempo robot', 'Somma del tempo di pulizia dei due RoboClean, calcolato a intervalli di ' + model.intervalMinutes + ' min.'],
        ['Verifica del recupero', model.plannedRows + ' filari trattati e ' + model.controlRows
          + ' filari di controllo. La finestra di verifica è specifica per ogni strategia.'],
        ['Versione della prova', model.version],
      ].map(([term, value]) => '<dt>' + esc(term) + '</dt><dd>' + esc(value) + '</dd>').join('');
      paintMetrics();
      el('comparison').hidden = false;
    }

    function paintHistory(data, append) {
      const items = data.history.map(item => '<li><strong>' + esc(item.author) + '</strong><p>'
        + esc(labelAt(item.at)) + ' · ' + esc(item.rateCents === null ? 'Costo da definire' : euros.format(item.rateCents / 100) + '/h')
        + '</p><button type="button" class="subtle plan-control" data-trial="' + esc(item.id)
        + '" aria-label="' + esc('Riapri prova del ' + labelAt(item.at) + ' di ' + item.author) + '">Riapri</button></li>').join('');
      if (append) history.insertAdjacentHTML('beforeend', items);
      else history.innerHTML = items;
      el('empty').hidden = history.children.length > 0;
      nextBefore = data.nextBefore;
      more.hidden = nextBefore === null;
    }

    async function load(filters = {}, change) {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      attempt = { filters, change };
      retry.hidden = true;
      save.disabled = rate.disabled = current.disabled = more.disabled = true;
      message(change ? 'Salvataggio della prova…' : 'Caricamento delle prove…');
      try {
        const data = await request(change, controller.signal, filters);
        if (controller.signal.aborted) return;
        if (data.model?.origin !== 'simulazione' || data.model.variants?.length !== 2) {
          throw new Error('Il confronto di Fossano non è disponibile.');
        }
        if (!filters.prima) paintComparison(data);
        paintHistory(data, Boolean(filters.prima));
        draft = null;
        if (change) message('Prova salvata.', 'success');
        else if (filters.prova) {
          message('Prova riaperta con le ipotesi originali.', 'success');
          feedback.focus();
        } else message('');
      } catch (error) {
        if (controller.signal.aborted) return;
        message(error.message);
        retry.hidden = false;
      } finally {
        pending = null;
        save.disabled = rate.disabled = current.disabled = more.disabled = false;
      }
    }

    rate.addEventListener('input', paintMetrics);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (pending || !model || !rate.checkValidity()) return;
      const cents = rateCents();
      if (draft?.version !== model.version || draft?.rateCents !== cents) {
        draft = { version: model.version, rateCents: cents, requestId: crypto.randomUUID() };
      }
      void load({}, draft);
    });
    history.addEventListener('click', event => {
      const button = event.target.closest('[data-trial]');
      if (button) void load({ prova: button.dataset.trial });
    });
    retry.addEventListener('click', () => { if (attempt) void load(attempt.filters, attempt.change); });
    current.addEventListener('click', () => { void load(); });
    more.addEventListener('click', () => { void load({ prima: nextBefore }); });

    return {
      show(visible) { if (visible && !model && !attempt) void load(); },
      destroy() { pending?.abort(); },
    };
  }

  window.SolarOakCabinaBanco = { mount };
})();
