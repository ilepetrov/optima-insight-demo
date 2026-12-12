(() => {
  const decimal = digits => new Intl.NumberFormat('it-IT', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: 'always' });
  const mwh = value => decimal(3).format(value / 1000000) + ' MWh';
  const kwh = value => decimal(1).format(value / 1000) + ' kWh';
  const points = value => (value > 0 ? '+' : '') + decimal(1).format(value * 100) + ' p.p.';
  const format = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' });
  const short = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
  const monthName = new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', month: 'long' });
  const when = at => at == null ? '—' : format.format(at);
  const pace = speed => speed === 60 ? '1 ora simulata al minuto' : speed + ' minuti simulati al minuto';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const combine = (prior, current) => Object.fromEntries(Object.entries(prior).map(([key, value]) =>
    [key, Array.isArray(value) ? value.map((number, i) => number + current[key][i]) : value + current[key]]));

  function slice(payload, count, at) {
    const { day, calendar } = payload;
    const zero = Object.fromEntries(Object.entries(day.opening).map(([key, value]) => [key, Array.isArray(value) ? value.map(() => 0) : 0]));
    const rows = day.samples.slice(0, count);
    const today = rows.reduce(combine, zero);
    const cutoff = Math.min(at, day.end - 1);
    const sample = day.samples[Math.min(count, day.samples.length - 1)];
    const jobs = payload.jobs.filter(job => job.at <= cutoff).map(job => {
      const stage = job.stages.findLast(item => item.at <= cutoff);
      return { ...job, stage: job.order === sample.job ? { ...stage, rows: sample.pairs * 2 } : stage };
    });
    const completed = jobs.filter(job => job.complete !== null && job.complete >= day.start && job.complete <= cutoff).length;
    const faults = (payload.faults || []).filter(fault => fault.at <= cutoff);
    return { payload, day, calendar, count, at, today, annual: combine(day.opening, today), month: combine(day.monthOpening, today),
      sample, jobs, faults, completed, completedYear: payload.completedBeforeDay + completed,
      lastProof: jobs.findLast(job => job.verifiedAt !== null && job.verifiedAt <= cutoff),
    };
  }

  async function connect(read, date, onError = () => {}) {
    let payload, observedAt, pending, retryAt = 0, cached, stopped = false, failed = false;
    const receiving = new AbortController();
    async function refresh() {
      if (stopped || pending) return pending;
      pending = (async () => {
        try {
          const next = await read(date, receiving.signal);
          if (stopped) return;
          if (!next.calendar || !next.day?.samples?.length) throw new Error('Il calendario di Fossano non è disponibile.');
          payload = next;
          observedAt = performance.now();
          cached = null;
          failed = false;
        } catch (error) {
          if (stopped) return;
          if (!payload) throw error;
          failed = true;
          onError(error);
        } finally {
          retryAt = performance.now() + 2500;
          pending = null;
        }
      })();
      return pending;
    }
    await refresh();
    const timer = setInterval(refresh, 30000);
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    return {
      frame(now = performance.now()) {
        const { calendar } = payload;
        const estimate = calendar.now + Math.max(0, now - observedAt);
        const live = window.SolarOakTempoFossano.position(calendar, estimate);
        const otherDay = date ? null : live >= payload.day.end ? payload.next : live < payload.day.start ? payload.previous : null;
        const packet = otherDay ? { ...payload, ...otherDay } : payload;
        const { day } = packet;
        if (!date && !calendar.replay && live >= payload.day.end && payload.day.end < calendar.end && now >= retryAt) refresh();
        const at = date ? (calendar.at ?? day.end) : Math.max(day.start, Math.min(day.end, live));
        const count = Math.min(day.samples.length, Math.floor((at - day.start) / calendar.quarter));
        const ledgerTime = Math.min(day.end - 1, day.start + count * calendar.quarter);
        if (cached?.day !== day || cached.count !== count) cached = slice(packet, count, ledgerTime);
        return { ...cached, at, liveAt: live, ledgerTime, archive: !!date, closed: !date && live >= calendar.end,
          waiting: !date && live >= day.end && day.end < calendar.end, stale: failed };
      },
      refresh,
      stop() { stopped = true; receiving.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', visible); },
    };
  }

  function calendarHref(href, view, ticket = '') {
    const target = new URL(href, location.href);
    if (view.calendar.replay) {
      target.searchParams.set('collaudo', view.calendar.replay.id);
      target.searchParams.delete('giorno');
      if (target.pathname.startsWith('/cabina_di_regia')) target.searchParams.set('modalita', 'pilota');
      if (!ticket) ticket = target.pathname.startsWith('/portale-cliente') ? 'CL-06' : 'RESA-06';
    } else if (view.archive) {
      target.searchParams.set('giorno', view.day.date);
      // a un'ora precisa: la stessa ora anche nella pagina di arrivo; a fine giornata, o con un'ora oltre l'ultimo
      // quarto d'ora (calendar.at == day.end, che si scriverebbe 00:00), non c'è un'ora da portare
      if (view.calendar.at != null && view.calendar.at < view.day.end) target.searchParams.set('ora', short.format(view.calendar.at));
    }
    if (ticket) target.searchParams.set('ticket', ticket);
    return target.pathname + target.search;
  }

  function controls(root, { dayPicker = true } = {}) {
    root.innerHTML = '<label>Data dello scenario <input type="date" aria-label="Data dello scenario"></label><a hidden>Segui ora</a><span class="calendar-message" role="status"></span>';
    const field = root.querySelector('input'), live = root.querySelector('a');
    const message = root.querySelector('.calendar-message');
    const liveUrl = new URL(location.href);
    liveUrl.searchParams.delete('giorno');
    liveUrl.searchParams.delete('ora');
    live.href = liveUrl.href;
    field.addEventListener('change', () => {
      if (!field.value || !field.checkValidity()) return;
      const url = new URL(location.href);
      url.searchParams.set('giorno', field.value);
      url.searchParams.delete('ora');
      location.assign(url.href);
    });
    return view => {
      const replay = view.calendar.replay;
      field.parentElement.hidden = Boolean(replay) || !dayPicker;
      field.min = view.calendar.first;
      field.max = view.calendar.last;
      if (document.activeElement !== field) field.value = view.day.date;
      live.hidden = !view.archive || Boolean(replay);
      const state = view.stale ? 'Connessione interrotta · aggiornamento in attesa'
        : replay ? replay.label + (view.liveAt >= replay.until ? ' · esito disponibile · ripetizione automatica'
          : ' · avanzamento automatico · ' + pace(view.calendar.speed))
        : view.waiting ? 'Apertura del giorno successivo…' : view.closed ? 'Anno simulato completato'
          : view.archive ? (view.calendar.at != null && view.calendar.at < view.day.end ? 'Consultazione alle ' + short.format(view.calendar.at) : 'Consultazione a fine giornata')
            : 'Avanzamento automatico · ' + pace(view.calendar.speed);
      if (message.textContent !== state) message.textContent = state;
    };
  }

  const api = { connect, controls, calendarHref, mwh, kwh, points, when, short, monthName, esc };
  window.SolarOakAnno = api;
})();
