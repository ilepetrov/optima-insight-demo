(() => {
  const { controls, mwh, kwh, points, when, monthName, esc, short } = window.SolarOakAnno;
  const icon = name => `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="./icone/solar-oak-ui.svg#${name}"/></svg>`;

  function report(view, internal) {
    const periods = [...view.payload.months, { month: view.day.date.slice(0, 7), totals: view.month }];
    return `<table class="calendar-table">
      <thead><tr><th scope="col">Mese</th>${internal ? '<th scope="col">Attesa</th><th scope="col">Perdite</th>' : ''}
        <th scope="col">Immessa</th><th scope="col">Recupero</th></tr></thead>
      <tbody>${periods.map(({ month, totals }) => `<tr><th scope="row">${monthName.format(Date.parse(month + '-01T12:00:00Z'))}</th>
        ${internal ? `<td>${mwh(totals.expected)}</td><td>${mwh(totals.expected - totals.export)}</td>` : ''}
        <td>${mwh(totals.export)}</td><td>${mwh(totals.recovery)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Da inizio anno</th>${internal ? `<td>${mwh(view.annual.expected)}</td><td>${mwh(view.annual.expected - view.annual.export)}</td>` : ''}
        <td>${mwh(view.annual.export)}</td><td>${mwh(view.annual.recovery)}</td></tr></tfoot></table>`;
  }

  function mount(root, connection, internal, requestPeriod) {
    root.innerHTML = `<header class="masthead calendar-head"><div><h1>${internal ? 'Solar OAK Performance' : 'Fossano (CN)'}</h1>
        <p class="muted">${internal ? 'Fossano (CN) · ' : ''}Parco dimostrativo · 5 MWp</p></div>
        <div class="calendar-date"><span class="source-label">Anno operativo simulato</span><time id="calendar-clock"></time></div></header>
      <div class="calendar-controls"></div>
      ${requestPeriod ? `<nav class="calendar-views" aria-label="Periodo di consultazione">
        <a href="#giornata">${icon('chart')} Giornata</a><a href="#storico">${icon('history')} Storico</a>
      </nav>
      <section id="storico" class="calendar-history" hidden>
        <article class="panel box"><header><h2>Storico mensile</h2><a class="scheda-link" id="history-live" href="#giornata">Torna al turno in corso</a></header>
          <form id="history-form" class="history-form">
            <div><label for="history-month">Mese</label><select id="history-month" required></select></div>
            <button class="history-submit" id="history-show" type="submit">Mostra dati</button>
          </form>
          <p class="muted">I totali coprono tutte le giornate del mese simulato. Il turno continua ad avanzare.</p>
          <p id="history-status" class="muted" role="status" hidden></p>
        </article>
        <article class="panel box" id="history-result" hidden>
          <header><div><h2>Riepilogo del periodo</h2><p class="muted" id="history-period-label"></p></div></header>
          <dl class="history-totals" id="history-totals"></dl>
          <h3>Giorno per giorno</h3><ol class="history-days" id="history-days"></ol>
        </article>
      </section>` : ''}
      <div id="giornata">
      <div class="kpis calendar-kpis" aria-label="Indicatori della giornata">
        ${internal ? '<article class="panel"><h2>Energia attesa</h2><strong id="calendar-expected"></strong><p>Con il meteo della giornata</p></article>' : ''}
        <article class="panel"><h2>Energia immessa</h2><strong id="calendar-export"></strong><p>Dal contatore simulato del giorno</p></article>
        ${internal ? '<article class="panel"><h2>Perdite</h2><strong id="calendar-gap"></strong><p>Attesa meno immessa nel giorno</p></article>' : '<article class="panel"><h2>Interventi RoboClean</h2><strong id="calendar-completions"></strong><p>Conclusi da inizio anno</p></article>'}
        <article class="panel highlight"><h2>Recupero stimato</h2><strong id="calendar-recovery"></strong><p>Da interventi verificati nel modello</p></article>
      </div>
      <div class="calendar-dashboard">
        <section class="panel box"><header><div><h2 class="section-icon">${icon('energy')} Produzione della giornata</h2><p class="muted">${internal ? 'Potenza attesa e immessa · MW' : 'Potenza immessa in rete · MW'}</p></div></header>
          ${internal ? '<div class="chart-legend"><span>Attesa</span><span>Immessa</span></div>' : ''}
          <canvas id="calendar-chart" role="img" aria-label="Andamento della potenza nell’arco della giornata"></canvas></section>
        <section class="panel box"><header><h2 class="section-icon">${icon(internal ? 'ticket' : 'robot')} ${internal ? 'Ticket e verifica' : 'Interventi RoboClean'}</h2></header><div id="calendar-jobs"></div></section>
        <section class="panel box calendar-full" id="scheda-verifica" aria-labelledby="calendar-verifica-title">
          <header><h2 id="calendar-verifica-title" class="section-icon">${icon('check')} Scheda di verifica</h2></header><div id="calendar-verifica"></div>
        </section>
        <section class="panel box calendar-full"><header><div><h2>Bilancio da inizio anno</h2><p class="muted">Energia simulata fino al campione della giornata visualizzata.</p></div></header>
          <div class="calendar-scroll" id="calendar-report"></div></section>
        ${internal ? `<section class="panel box calendar-full"><header><h2 class="section-icon">${icon('chart')} Perdite per causa</h2></header><div id="calendar-losses"></div><p class="muted" id="calendar-weather"></p></section>` : ''}
      </div></div>`;
    const byId = id => root.querySelector('#calendar-' + id);
    const put = (id, value) => { byId(id).textContent = value; };
    const setControls = controls(root.querySelector('.calendar-controls'));
    const preferred = connection.frame().calendar.replay ? (internal ? 'RESA-06' : 'CL-06')
      : new URLSearchParams(location.search).get('ticket');
    const role = internal ? 'performance' : 'customer';
    const canvas = byId('chart');
    const historyPanel = root.querySelector('#storico');
    const historyView = requestPeriod && window.SolarOakStorico.mount(historyPanel, requestPeriod, '#giornata');
    let last, view, lastSheet;

    function showLinkedView() {
      const showHistory = location.hash === '#storico';
      root.dataset.history = String(showHistory);
      historyPanel.hidden = !showHistory;
      root.querySelector('#giornata').hidden = showHistory;
      for (const link of root.querySelectorAll('.calendar-views a')) {
        if ((link.hash === '#storico') === showHistory) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
      if (showHistory) historyView.show(view);
      else draw();
    }

    function draw() {
      if (!view || !canvas.clientWidth) return;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const scale = Math.min(2, devicePixelRatio || 1);
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d');
      const palette = getComputedStyle(canvas);
      const color = name => palette.getPropertyValue('--' + name).trim();
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const x = index => 34 + (width - 54) * index / Math.max(1, view.day.samples.length - 1);
      const y = power => height - 26 - (height - 40) * power / 5;
      ctx.font = '12px Instrument Sans, system-ui'; ctx.fillStyle = color('muted');
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      for (let power = 0; power <= 5; power++) {
        ctx.beginPath(); ctx.moveTo(34, y(power)); ctx.lineTo(width - 13, y(power));
        ctx.strokeStyle = color('line'); ctx.stroke(); ctx.fillText(power, 27, y(power));
      }
      ctx.textAlign = 'left'; ctx.fillText(short.format(view.day.start), 34, height - 11);
      ctx.textAlign = 'right'; ctx.fillText(short.format(view.day.end - 60000), width - 13, height - 11);
      const rows = view.day.samples.slice(0, Math.min(view.day.samples.length, view.count + 1));
      if (rows.length > 1) {
        ctx.beginPath();
        ctx.moveTo(x(0), y(0));
        rows.forEach((row, index) => ctx.lineTo(x(index), y(row.export / 250000)));
        ctx.lineTo(x(rows.length - 1), y(0));
        ctx.closePath();
        ctx.fillStyle = color('chart-area');
        ctx.fill();
      }
      for (const [key, stroke] of internal ? [['expected', color('blue')], ['export', color('green')]] : [['export', color('green')]]) {
        ctx.beginPath();
        rows.forEach((row, index) => index ? ctx.lineTo(x(index), y(row[key] / 250000)) : ctx.moveTo(x(0), y(row[key] / 250000)));
        ctx.setLineDash(key === 'expected' ? [5, 4] : []);
        ctx.lineWidth = key === 'expected' ? 1.5 : 2.3;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = stroke; ctx.stroke();
      }
    }

    function jobMarkup(job, cutoff) {
      const { stage } = job;
      const verified = Number.isFinite(job.verifiedAt) && job.verifiedAt <= cutoff;
      const completed = Number.isFinite(job.complete) && job.complete <= cutoff;
      const gain = Number.isFinite(job.gain) ? points(job.gain) + ' sui filari trattati' : 'Esito numerico non disponibile';
      const energy = internal && Number.isFinite(job.verificationWh) ? ' · ' + kwh(job.verificationWh) + ' nella finestra' : '';
      const id = internal ? `${job.id} · ${job.mission}` : job.mission;
      const tone = verified ? 'verified' : completed ? 'waiting' : stage.status.startsWith('Sospeso') ? 'waiting' : 'planned';
      return `<article class="calendar-job"><header><strong>${esc(id)} · Settore ${'ABCDE'[job.sector]}</strong><span class="state" data-tone="${tone}">${esc(stage.status)}</span></header>
        <p class="muted">Aperto ${when(job.at)} · ${stage.rows}/16 filari trattati</p>
        ${internal ? `<p>${esc(stage.reason)}</p>` : ''}
        ${completed ? `<p>Missione conclusa ${when(job.complete)}</p>` : ''}
        ${verified ? `<p>Verifica ${when(job.verifiedAt)} · ${gain}${energy}</p>`
          : completed ? '<p>Recupero in verifica</p>' : ''}
        ${internal ? `<ol class="timeline">${job.stages.filter(item => item.at <= cutoff).slice(-5).map(item => `<li><time>${when(item.at)}</time><strong>${esc(item.status)}</strong></li>`).join('')}</ol>` : ''}
        <a class="scheda-link" href="${esc(window.SolarOakVerifica.href(role, view, job))}">Apri scheda intervento <span class="scheda-sr">${esc(job.mission)}</span>${icon('arrow')}</a>
        </article>`;
    }

    function update() {
      view = connection.frame();
      const stamp = view.archive || view.at >= view.day.end ? view.day.end - 60000 : view.at;
      put('clock', when(stamp));
      root.dataset.campione = String(view.ledgerTime);
      setControls(view);
      const key = view.day.date + '/' + view.count;
      if (key === last) return;
      last = key;
      const sheet = window.SolarOakVerifica.markup(view, preferred, role);
      if (sheet !== lastSheet) {
        byId('verifica').innerHTML = sheet;
        lastSheet = sheet;
      }
      put('export', mwh(view.today.export));
      put('recovery', kwh(view.today.recovery));
      if (internal) {
        put('expected', mwh(view.today.expected));
        put('gap', kwh(view.today.expected - view.today.export));
        const labels = ['Sporco', 'Inverter', 'Limite di rete', 'Residuo', 'Inseguitori'];
        const colors = ['soil', 'inverter', 'grid', 'residual', 'tracker'];
        const maxLoss = Math.max(1, ...view.today.losses);
        byId('losses').innerHTML = `<ul class="loss-list">${labels.map((label, i) =>
          `<li class="${colors[i]}"><div><span>${label}</span><b>${kwh(view.today.losses[i])}</b></div>
          <meter aria-label="${label}" min="0" max="${maxLoss}" value="${Math.max(0, view.today.losses[i])}"></meter></li>`).join('')}</ul>`;
        const { solar, rain, events, grass } = view.payload.weather;
        put('weather', [solar, rain, 'Raffiche e distribuzione delle piogge modellate', events, grass].filter(Boolean).join(' · '));
      } else put('completions', view.completedYear);
      const ordered = view.jobs.slice().reverse();
      const selected = preferred ? ordered.find(job => job.id === preferred || job.mission === preferred) : null;
      const cutoff = Math.min(view.ledgerTime, view.day.end - 1);
      const faults = internal ? view.faults.map(fault => `<article class="calendar-job"><p><strong>${esc(fault.id)} · Settore ${'ABCDE'[fault.sector]}</strong> · ${fault.end <= cutoff ? 'Chiuso' : 'In gestione'}</p><p class="muted">Derating rilevato ${when(fault.at)}</p></article>`).join('') : '';
      byId('jobs').innerHTML = (selected ? [selected, ...ordered.filter(job => job !== selected)] : ordered)
        .map(job => jobMarkup(job, cutoff)).join('') + faults || '<p class="muted">Nessun intervento registrato a questa data.</p>';
      byId('report').innerHTML = report(view, internal);
      draw();
    }

    root.hidden = false;
    update();
    if (historyView) {
      showLinkedView();
      window.addEventListener('hashchange', showLinkedView);
    }
    if (location.hash === '#scheda-verifica') root.querySelector('#scheda-verifica').scrollIntoView();
    const timer = setInterval(update, 450);
    window.addEventListener('resize', draw);
    window.addEventListener('solaroak-tema', draw);
    return () => {
      clearInterval(timer);
      window.removeEventListener('resize', draw);
      window.removeEventListener('solaroak-tema', draw);
      window.removeEventListener('hashchange', showLinkedView);
      historyView?.destroy();
      delete root.dataset.history;
      root.hidden = true;
      root.replaceChildren();
    };
  }

  window.SolarOakQuadriAnno = { mount, report };
})();
