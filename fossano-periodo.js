(() => {
  const dateFormat = new Intl.DateTimeFormat('it-IT', { dateStyle: 'long', timeZone: 'Europe/Rome' });
  const monthFormat = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const date = value => dateFormat.format(new Date(value + 'T12:00:00Z'));

  function mount(panel, request, dayAnchor = '#produzione') {
    const { esc, mwh, kwh } = window.SolarOakAnno;
    const get = id => panel.querySelector('#history-' + id);
    const form = get('form'), kind = get('kind'), month = get('month'), from = get('from'), through = get('through');
    const status = get('status'), result = get('result'), button = get('show');
    let started = false, pending;
    const live = new URL(location.href);
    live.searchParams.delete('giorno');
    live.searchParams.delete('ticket');
    live.hash = dayAnchor;
    get('live').href = live.href;

    function setMode() {
      const monthly = kind.value === 'month', range = kind.value === 'range';
      get('month-wrap').hidden = month.disabled = !monthly;
      get('from-wrap').hidden = from.disabled = monthly;
      get('through-wrap').hidden = through.disabled = !range;
      get('from-label').textContent = range ? 'Dal' : 'Giorno';
      through.min = from.value || from.min;
    }

    function feedback(note) {
      status.textContent = note;
      status.hidden = !note;
    }

    const definition = ([key, value]) => '<div><dt>' + esc(key) + '</dt><dd>' + esc(value) + '</dd></div>';
    const activity = row => [
      ['Recupero stimato', kwh(row.recoveryWh)],
      ['Missioni concluse', row.completed],
      ...(row.missing === undefined ? [] : [['Letture inverter mancanti', row.missing]]),
    ];
    function paint(data) {
      const { totals, days } = data;
      get('period-label').textContent = data.from === data.through ? date(data.from)
        : 'Dal ' + date(data.from) + ' al ' + date(data.through);
      get('totals').innerHTML = [['Energia immessa', mwh(totals.energyWh)], ...activity(totals)].map(definition).join('');
      get('days').innerHTML = days.map(row => {
        const detail = new URL(live.href);
        detail.searchParams.set('giorno', row.date);
        return '<li><details><summary><time datetime="' + esc(row.date) + '">' + esc(date(row.date))
          + '</time><strong>' + esc(mwh(row.energyWh)) + '</strong></summary><div class="event-detail"><dl>'
          + activity(row).map(definition).join('') + '</dl><a class="scheda-link" href="' + esc(detail.href)
          + '">Apri la produzione della giornata</a></div></details></li>';
      }).join('');
      result.hidden = false;
    }

    async function load() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const mode = kind?.value || 'month';
      const filters = mode === 'month' ? { mese: month.value }
        : mode === 'range' ? { dal: from.value, al: through.value } : { giorno: from.value };
      result.hidden = true;
      button.disabled = true;
      feedback('Caricamento del periodo…');
      try {
        const data = await request(filters, controller.signal);
        if (pending !== controller) return;
        paint(data);
        feedback('');
      } catch (error) {
        if (pending === controller && !controller.signal.aborted) feedback(error.message);
      } finally {
        if (pending === controller) {
          pending = null;
          button.disabled = false;
        }
      }
    }

    kind?.addEventListener('change', setMode);
    from?.addEventListener('change', setMode);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void load();
    });

    return {
      show(view) {
        if (started) return;
        started = true;
        const { first, last } = view.calendar;
        const day = view.day.date;
        const firstMonth = new Date(first.slice(0, 7) + '-01T00:00:00Z');
        const lastMonth = last.slice(0, 7);
        for (const cursor = firstMonth; cursor.toISOString().slice(0, 7) <= lastMonth; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
          month.add(new Option(monthFormat.format(cursor), cursor.toISOString().slice(0, 7)));
        }
        month.value = day.slice(0, 7);
        if (kind) {
          for (const field of [from, through]) {
            field.min = first;
            field.max = last;
            field.value = day;
          }
          setMode();
        }
        void load();
      },
      destroy() { pending?.abort(); },
    };
  }

  window.SolarOakStorico = { mount };
})();
