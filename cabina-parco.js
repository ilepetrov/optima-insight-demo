(() => {
  function mount(root, source) {
    const { sites, bounds, homes, rowAreaSqm } = window.SolarOakDemo;
    const demo = source.mode === 'simulazione';
    const annual = source.annual;
    const linkedTicket = () => {
      const params = new URLSearchParams(location.search);
      return window.SolarOakTempoFossano.playbackOf(params) ? 'RESA-06' : params.get('ticket');
    };
    root.classList.add('parco-cabina');
    root.classList.toggle('has-sector-map', Boolean(annual));
    root.dataset.mode = source.mode;
    root.dataset.pageActive = 'overview';
    root.replaceChildren(document.getElementById('cabina-parco-ui').content.cloneNode(true));
    window.SolarOakTema.sync();
    const numberFormat = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const energyFormat = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    const integerFormat = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });
    const decimalFormat = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
    const amountFormat = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
    const mapRobotColors = ['#ffd27e', '#a2edff'];
    const arrowIcon = '<svg class="cabina-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>';
    const robotIcon = '<svg class="robot-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16h20v5H6zM8 16l3-7h10l3 7m-12-3h8m-14 8-2 4h24l-2-4m-16 4v-3m4 3v-3m4 3v-3m4 3v-3"/><path d="M6 18h3m14 0h3"/></svg>';
    const element = id => root.querySelector('#' + id);
    const put = (id, value) => { element(id).textContent = value; };
    const workPanel = source.work && window.SolarOakCabinaTicket.mount(element('gestione-ticket'), source.work, renderTriage);
    const agenda = workPanel && window.SolarOakCabinaPiano.calendar(element('calendario-interventi'));
    const handover = source.handover && window.SolarOakCabinaConsegne.mount(element('passaggio-consegne'), source.handover);
    const trials = source.trials && window.SolarOakCabinaBanco.mount(element('banco-prove'), source.trials);
    const historyView = source.period && window.SolarOakStorico.mount(element('storico'), source.period);
    const readingsEnabled = annual && Boolean(source.access);
    root.querySelector('[data-page="period"]').hidden = !historyView;
    root.querySelector('[data-page="agenda"]').hidden = !agenda;
    root.querySelector('[data-page="handover"]').hidden = !handover;
    root.querySelector('[data-page="trials"]').hidden = !trials;
    root.querySelector('[data-page="readings"]').hidden = !readingsEnabled;
    element('energy-sources-link').hidden = !readingsEnabled;
    element('energy-history-link').hidden = !historyView;
    if (workPanel) element('ticket-list').addEventListener('click', event => {
      const button = event.target.closest('[data-work-ticket]');
      if (button) workPanel.select(button.dataset.workTicket);
    });
    const html = value => String(value ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[ch]));
    const shown = (value, suffix = '') => value == null || !Number.isFinite(Number(value)) ? '—' : decimalFormat.format(value) + suffix;
    const mw = value => value == null ? 'Dato assente' : numberFormat.format(value) + ' MW';
    const kwh = value => value == null ? 'In attesa' : decimalFormat.format(value) + ' kWh';
    const percent = value => value == null ? 'In attesa' : decimalFormat.format(value * 100) + ' %';
    const realDateTime = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' });
    const realDate = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit' });
    const when = (minute, withSeconds = false) => {
      if (minute == null) return '—';
      if (!demo || annual) return realDateTime.format(minute);
      const clock = Math.floor(minute) % 1440;
      const digits = number => String(number).padStart(2, '0');
      const time = digits(Math.floor(clock / 60)) + ':' + digits(clock % 60);
      return 'G' + (Math.floor(minute / 1440) + 1) + ' ' + time + (withSeconds ? ':' + digits(Math.round(minute * 60) % 60) : '');
    };
    const park = element('park');
    const chart = element('production');
    const menu = element('toggle-sezioni');
    const themeColors = () => {
      const style = getComputedStyle(root);
      const color = name => style.getPropertyValue('--' + name).trim();
      return { muted: color('muted'), line: color('line'), mint: color('mint'), blue: color('blue'),
        mapStart: color('map-start'), mapEnd: color('map-end'), mapShadow: color('map-shadow') };
    };
    let palette = themeColors();
    let calendarControls, lastSheet;
    if (annual) {
      element('cabina-calendar').hidden = false;
      calendarControls = window.SolarOakAnno.controls(element('cabina-calendar'), { dayPicker: !historyView });
      element('cabina-calendar-total').hidden = false;
      element('turn-estimate').hidden = true;
      element('turn-source-note').hidden = true;
      element('annual-source-note').hidden = false;
      element('outcome-legacy').hidden = true;
      element('cabina-verifica-content').hidden = false;
      element('outcome-label').hidden = true;
      put('outcome-title', 'Scheda intervento');
      put('verified-label', 'Minuti validi dopo la pulizia');
      put('chart-note', 'Serie di produzione del giorno selezionato');
    }
    if (!demo) {
      park.setAttribute('aria-label', 'Planimetria del sito e posizioni dai robot con telemetria aggiornata');
      chart.setAttribute('aria-label', 'Energia registrata per giorno');
    }
    const sections = Array.from(root.querySelectorAll('[data-screen]'));
    const navigation = Array.from(root.querySelectorAll('[data-page]'));
    const titles = Object.fromEntries(navigation.map(button => [button.dataset.page, button.querySelector('span').textContent]));
    const descriptions = {
      overview: demo ? 'Seleziona un settore per vedere potenza, robot in attività e ticket aperti.' : 'Controlla la mappa e le ultime telemetrie disponibili per l’impianto.',
      energy: demo ? 'Confronta la potenza immessa con quella attesa dal meteo e controlla lo stato degli inverter.' : 'Consulta la produzione giornaliera registrata e l’anagrafica dei filari.',
      period: 'Consulta energia, pulizie concluse e letture mancanti per un giorno, un mese o un intervallo simulato.',
      fleet: 'Controlla dove sono i robot, a che punto sono le missioni e quali rapporti sono arrivati.',
      triage: 'Valuta le segnalazioni, vedi chi le sta seguendo e apri i ticket per decidere le prossime azioni.',
      agenda: 'Consulta le finestre di pulizia approvate. Per fissare o spostare un intervento, apri il suo ticket.',
      handover: 'Indica al prossimo operatore quali casi richiedono attenzione e controlla chi ha preso visione.',
      trials: 'Confronta due orari di intervento per CL-06 nello stesso periodo simulato, poi salva la prova con il costo scelto.',
      readings: 'Controlla quando contatore, inverter e meteo virtuali si sono aggiornati e quali letture mancano.',
      log: 'Apri un evento per leggere che cosa è successo, perché e a quale intervento si riferisce.',
      outcome: demo ? 'Confronta i filari puliti con quelli di controllo per capire quanta energia attribuire all’intervento.' : 'Consulta gli esiti delle verifiche di rendimento registrate per questo impianto.',
      tools: 'Consulta i quadri specialistici dell’impianto.',
    };
    const hashes = {
      overview: '#mappa', energy: '#produzione', period: '#storico', fleet: '#missioni', triage: '#triage',
      agenda: '#calendario-interventi', handover: '#passaggio-consegne', trials: '#banco-prove',
      readings: '#fonti-dati', log: '#registro-operativo', outcome: '#scheda-verifica',
    };
    function sectionHeader(next) {
      put('park-title', annual && next === 'overview' ? 'Fossano' : titles[next] || 'Strumenti operatore');
      put('section-purpose', descriptions[next]);
    }
    sectionHeader('overview');
    const linkedSector = new URLSearchParams(location.search).get('settore');
    let state, selected = annual && sites.some(site => site.id === linkedSector) ? linkedSector : '';
    let plan = false, page = 'overview', frame;
    function cabinaLink(hash, ticket, sector = selected) {
      const url = new URL(location.href);
      url.searchParams.delete('ticket');
      if (ticket) url.searchParams.set('ticket', ticket);
      if (sector) url.searchParams.set('settore', sector);
      url.hash = hash;
      return url.pathname + url.search + url.hash;
    }
    const ticketHash = workPanel ? '#gestione-ticket' : '#triage';
    const sectors = (demo ? sites : []).map(site => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = site.id;
      button.setAttribute('aria-label', 'Settore ' + site.id);
      button.setAttribute('aria-pressed', String(site.id === selected));
      if (annual) button.setAttribute('aria-controls', 'sector-info');
      button.addEventListener('click', () => focusSite(site.id));
      element('sectors').append(button);
      return button;
    });

    let sectorHits = [];
    let lastUpdate = -Infinity;
    let lastPaint = -Infinity;

    function parkCaption() {
      if (!demo) return state.rows.length ? 'Geometria da anagrafica · posizioni con telemetria aggiornata' : 'Geometria del sito non disponibile';
      const focus = state.power.signals.find(signal => signal.id === selected);
      if (!focus) {
        if (annual) return 'Seleziona un settore sulla mappa o dall’elenco A–E.';
        return state.weather.poa < 5 ? 'Turno serale · apparati e percorsi' : 'Cinque settori · posizione aggiornata dei RoboClean';
      }
      if (annual) return 'Settore ' + focus.id + ' selezionato';
      return 'Settore ' + focus.id + ' · ' + focus.inverter + ' · ' + mw(focus.ac) + ' · ' + signalStatus(focus);
    }

    function focusSite(id) {
      selected = !annual && selected === id ? '' : id;
      for (const [index, button] of sectors.entries()) button.setAttribute('aria-pressed', String(sites[index].id === selected));
      if (annual) {
        const url = new URL(location.href);
        url.searchParams.set('settore', selected);
        if (url.href !== location.href) history.replaceState(history.state, '', url.href);
        render();
        if (window.matchMedia('(max-width: 830px)').matches) {
          element('sector-name').focus({ preventScroll: true });
          element('sector-info').scrollIntoView({ block: 'start' });
        }
        return;
      }
      put('light', parkCaption());
      paintPark();
    }

    function show(next) {
      page = next;
      root.dataset.pageActive = next;
      sectionHeader(next);
      for (const button of navigation) {
        if (button.dataset.page === next) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
      for (const section of sections) section.hidden = section.dataset.screen !== page;
      handover?.show(next === 'handover');
      trials?.show(next === 'trials');
      if (next === 'period') historyView?.show(state.annual);
      render();
    }
    menu.addEventListener('click', () => menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true')));
    for (const button of navigation) button.addEventListener('click', () => {
      const next = button.dataset.page;
      const linked = hashes[next];
      if (annual && linked) {
        const url = new URL(location.href);
        url.searchParams.delete('ticket');
        url.hash = linked;
        if (url.href !== location.href) history.replaceState(history.state, '', url.href);
      }
      show(next);
      menu.setAttribute('aria-expanded', 'false');
      if (menu.getClientRects().length) element('park-title').focus();
    });

    element('map-view').addEventListener('click', () => {
      plan = !plan;
      put('map-view-label', plan ? 'Vista isometrica' : 'Vista in pianta');
      paintPark();
    });
    park.addEventListener('click', event => {
      const rect = park.getBoundingClientRect();
      const x = (event.clientX - rect.left) * park.clientWidth / rect.width;
      const y = (event.clientY - rect.top) * park.clientHeight / rect.height;
      const hit = (annual && sectorHits.find(item => item.points.every(([ax, ay], i) => {
        const [bx, by] = item.points[(i + 1) % item.points.length];
        return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
      }))) || sectorHits.find(item => Math.hypot(x - item.x, y - item.y) < (annual ? 12 : 24));
      if (hit) focusSite(hit.id);
    });

    function signalStatus(signal) {
      if (signal.quality === 'missing') return 'Segnale assente';
      if (signal.alarm) return 'Derating termico';
      if (signal.expected === 0) return 'Notte';
      if (state.power.restricted) return 'Limite di rete';
      return 'In linea';
    }

    function renderStatus() {
      if (!demo) {
        const { site, banco, errors, rows, fleet, updatedAt, production, cases, incidentsAvailable, gustForecast, forecastAt } = state;
        const latest = production.at(-1);
        put('park-location', site.name || state.siteId);
        put('park-spec', [site.mwp == null ? '' : shown(Number(site.mwp), ' MWp'), rows.length + ' filari con geometria'].filter(Boolean).join(' · '));
        put('mode-label', banco ? 'Operativo · sito di banco' : 'Modalità operativa');
        put('turn', '');
        put('clock', updatedAt == null ? 'In attesa di dati' : when(updatedAt));
        root.dataset.sourceStatus = !updatedAt || errors.length || state.minute - updatedAt > 45000 ? 'stale' : 'updated';
        put('power', '—');
        put('reference', 'Lettura istantanea non disponibile');
        put('energy', shown(latest?.mwh, ' MWh'));
        put('energy-note', latest ? 'Serie giornaliera · ' + realDate.format(latest.at) : 'Dato assente');
        put('poa', '—');
        put('gust', gustForecast == null || !forecastAt ? 'Dato assente' : 'Raffica prevista ' + shown(gustForecast, ' m/s') + ' · ' + when(forecastAt));
        put('ticket-count', incidentsAvailable ? cases.length : '—');
        put('nav-ticket', incidentsAvailable && cases.length ? cases.length : '');
        const observable = fleet.filter(unit => unit.available && unit.source === 'Reale');
        put('fleet-count', observable.length ? observable.filter(unit => unit.active).length + ' robot reali operativi' : 'Telemetria reale non disponibile');
        if (errors.length) put('reference', 'Flussi con errore · ' + errors.length);
        return cases.slice().sort((a, b) => b.priority - a.priority);
      }
      const { power, weather, cases, fleet, energy } = state;
      const open = cases.filter(item => item.status !== 'Chiuso').sort((a, b) => b.priority - a.priority || a.changed - b.changed);
      const active = fleet.filter(unit => unit.phase !== 'In base' && !unit.phase.startsWith('Sospeso')).length;
      const waiting = fleet.filter(unit => unit.phase.startsWith('Sospeso')).length;
      if (annual) {
        const view = state.annual;
        // In archivio a un'ora precisa l'orologio mostra quell'ora, non la fine del giorno.
        const atHour = view.archive && view.calendar.at != null;
        const clock = (view.archive && !atHour) || view.at >= view.day.end ? view.day.end - 60000 : view.at;
        put('clock', when(clock));
        put('turn', '· ' + view.calendar.year);
        put('mode-label', view.archive ? (atHour ? 'Giornata simulata' : 'Fine giornata simulata') : 'Turno simulato');
        put('energy-label', 'Energia di oggi');
        put('energy-note', 'Contatore simulato');
        const { mwh, kwh: recoveryKwh } = window.SolarOakAnno;
        put('cabina-calendar-total', 'Mese ' + mwh(view.month.export) + ' · Da inizio anno ' + mwh(view.annual.export)
          + ' · Recupero stimato nel giorno ' + recoveryKwh(view.today.recovery));
        root.dataset.campione = String(view.ledgerTime);
        calendarControls(view);
      } else {
        put('clock', when(state.lastSample, true));
        put('turn', '· ' + (state.turn + 1));
      }
      put('power', mw(power.exported));
      put('reference', 'Attesa meteo ' + mw(power.expected));
      put('energy', energyFormat.format(energy) + ' MWh');
      put('poa', integerFormat.format(weather.poa) + ' W/m²');
      put('gust', 'Raffica ' + decimalFormat.format(weather.gust) + ' m/s');
      put('ticket-count', open.length);
      put('nav-ticket', open.length || '');
      put('fleet-count', waiting ? waiting + ' RoboClean sospesi' : active + ' RoboClean operativi');
      return open;
    }

    function fleetCards(detailed) {
      return state.fleet.map((unit, index) => `
        <article class="robot-entry" style="--robot-color:var(--${index % 2 ? 'blue' : 'amber'})">
          <div><b>${robotIcon}${html(unit.id)}</b><small>${html(unit.phase)}${unit.row ? ' · ' + html(unit.row) : ''}</small></div>
          ${unit.battery == null ? '' : `<progress aria-label="Batteria ${html(unit.id)}" max="100" value="${unit.battery}"></progress>`}
          <p>${unit.battery == null ? 'Carica non disponibile' : integerFormat.format(unit.battery) + '% di batteria'}${unit.missionId ? ' · ' + html(unit.missionId) : ''}</p>
          ${!demo ? `<p>${html(unit.source)}${unit.timestamp ? ' · ' + when(unit.timestamp) : ''}${unit.alarm ? ' · ' + html(unit.alarm) : ''}</p>` : ''}
          ${!detailed ? '' : demo ? `<p>${html(unit.mode)} · ${unit.used == null ? 'Consumo in attesa del rapporto' : numberFormat.format(unit.used) + ' kWh dal turno'}</p>
          <p>Posizione nel modello ${integerFormat.format(unit.x)} m E, ${integerFormat.format(unit.y)} m S</p>
          <p>${unit.report ? 'Rapporto ' + html(unit.report.missionId) + ' · ' + unit.report.rows + ' filari · ' + when(unit.report.minute) : 'Rapporto in attesa'}</p>`
            : `<p>${unit.x === null ? 'Posizione non disponibile sulla mappa' : 'Posizione dal robot · ' + shown(unit.x, ' m') + ' / ' + shown(unit.y, ' m')}</p>`}
        </article>`).join('') || '<p class="context">Flotta non disponibile per questo impianto</p>';
    }

    const ticketMarkup = new WeakMap();
    function ticketTitle(item) {
      const title = html(item.id) + ' · ' + html(item.label);
      if (!demo || (annual ? !item.id.startsWith('RESA-') : item.id !== 'RESA-01')) return title;
      return `<a class="performance-link" data-performance-ticket="${html(item.id)}" href="./performance.html" target="_blank" rel="noopener" aria-label="Apri ${html(item.id)} in Solar OAK Performance">${title}</a>`;
    }
    function renderTicketPanel(id, markup) {
      const panel = element(id);
      if (ticketMarkup.get(panel) !== markup) {
        panel.innerHTML = markup;
        ticketMarkup.set(panel, markup);
      }
      if (!demo) return;
      for (const link of panel.querySelectorAll('[data-performance-ticket]')) {
        if (annual) {
          link.href = window.SolarOakAnno.calendarHref('/performance', state.annual, link.dataset.performanceTicket);
          continue;
        }
        const query = new URLSearchParams({ scenario: state.scenario, turn: state.turnId, at: state.lastSample, ticket: 'RESA-01', live: '1' });
        link.href = './performance.html?' + query;
      }
    }

    function renderOverview(open) {
      const event = state.events.findLast(item => item.type !== 'report');
      if (event) {
        put('action', [event.missionId || event.ticket, event.title || 'Decisione registrata'].filter(Boolean).join(' · '));
        put('action-reason', event.detail || 'Motivazione non disponibile');
        put('action-time', [event.actor, when(event.minute), event.source].filter(Boolean).join(' · '));
      } else {
        put('action', 'Decisioni non disponibili');
        put('action-reason', 'In attesa del registro operativo del sito.');
        put('action-time', '');
      }
      renderTicketPanel('queue', open.map(item => `
        <div class="queue-item"><strong>${annual ? `<a href="${html(cabinaLink(ticketHash, item.id, item.area))}">${html(item.id)} · ${html(item.label)}</a>` : ticketTitle(item)}</strong><small>${demo ? 'Settore ' : ''}${html(item.area)} · ${html(item.status)}${item.source ? ' · ' + html(item.source) : ''}</small></div>`
      ).join('') || (demo || state.incidentsAvailable ? '<p class="context">Nessun ticket aperto</p>' : '<p class="context">Stato incidenti non disponibile</p>'));
      put('light', parkCaption());
      put('clean-count', annual && !state.job ? 'Nessuna missione pianificata' : demo ? state.cleaned.size + ' di 16 filari trattati' : 'Stato dalle ultime telemetrie disponibili');
      element('fleet-mini').innerHTML = fleetCards(false);
      if (annual) renderSector(open);
    }

    function renderSector(open) {
      const panel = element('sector-info');
      const site = sites.find(item => item.id === selected);
      panel.hidden = !site;
      if (!site) return;

      const { annual: view, fleet, power } = state;
      const signal = power.signals.find(item => item.id === site.id);
      const sampleAt = view.day.start + Math.min(view.count, view.day.samples.length - 1) * view.calendar.quarter;
      const sampleLabel = view.stale || view.waiting ? 'ultimo campione disponibile' : 'campione';
      put('sector-name', 'Settore ' + site.id + ' · ' + site.name);
      put('sector-sample', 'Simulazione · ' + sampleLabel + ' ' + when(sampleAt));
      put('sector-output', mw(signal?.ac));
      element('sector-output').dataset.quality = signal?.ac == null ? 'missing' : 'fresh';
      put('sector-signal', site.inverter + ' · ' + (signal ? signalStatus(signal) : 'Segnale assente'));

      const robots = fleet.filter(unit => site.rows.some(row => row.id === unit.row) || (unit.phase !== 'In base'
        && Number.isFinite(unit.x) && Number.isFinite(unit.y)
        && unit.x >= site.x && unit.x <= site.x + site.width && unit.y >= site.y && unit.y <= site.y + site.depth));
      const tickets = open.filter(item => item.area === site.id);
      const hasIntervention = item => view.jobs.some(job => job.id === item.id);
      const openCount = tickets.length;
      if (!tickets.some(hasIntervention)) {
        const recent = state.cases.filter(item => item.area === site.id && item.status === 'Chiuso' && hasIntervention(item))
          .sort((a, b) => b.changed - a.changed)[0];
        if (recent) tickets.push(recent);
      }
      put('sector-robots-title', 'RoboClean nel settore (' + robots.length + ')');
      put('sector-tickets-title', 'Ticket del settore · ' + (openCount === 1 ? '1 aperto' : openCount + ' aperti'));
      element('sector-robots-empty').hidden = Boolean(robots.length);
      element('sector-tickets-empty').hidden = Boolean(tickets.length);
      renderTicketPanel('sector-robots', robots.map(unit => `<li class="sector-robot"><strong>${html(unit.id)}</strong><small>${html(unit.phase)}${unit.row ? ' · Filare ' + html(unit.row) : ''} · ${shown(unit.battery, '% batteria')}</small></li>`).join(''));

      renderTicketPanel('sector-tickets', tickets.map(item => {
        const href = cabinaLink(ticketHash, item.id, site.id);
        return `<li><a class="sector-ticket" href="${html(href)}" aria-label="Apri ticket ${html(item.id)}"><span><strong>${html(item.id)} · ${html(item.label)}</strong><small>${item.status === 'Chiuso' ? 'Ultimo intervento · ' : ''}${html(item.status)}</small></span><span class="sector-ticket-action" aria-hidden="true">Apri ticket ${arrowIcon}</span></a></li>`;
      }).join(''));
    }

    function renderEnergy() {
      if (!demo) {
        put('chart-note', 'Produzione storica giornaliera disponibile in piattaforma');
        element('chart-actual').innerHTML = '<i></i> Energia (MWh/giorno)';
        put('grid', 'Potenza istantanea e setpoint di rete non disponibili in questa vista.');
        put('signals-label', 'Filari nell’anagrafica');
        element('signals-head').innerHTML = '<tr><th>Filare</th><th>Stato</th><th>Difetti aperti</th></tr>';
        element('sector-table').innerHTML = state.rows.map(item => `<tr><th scope="row">${html(item.id)}</th><td>${html(item.status) || '—'}</td><td>${shown(item.faults)}</td></tr>`).join('');
        const sources = [
          ['Produzione giornaliera', state.production.length ? state.production.length + ' giorni disponibili' : 'Dato assente'],
          ['Anagrafica filari', state.rows.length ? state.rows.length + ' filari con geometria' : 'Dato assente'],
          ['Flussi con errore', state.errors.length ? state.errors.join(', ') : 'Nessun errore segnalato'],
        ];
        element('streams').innerHTML = sources.map(([label, value]) => `<div><dt>${label}</dt><dd>${html(value)}</dd></div>`).join('');
        paintProduction();
        return;
      }
      const { power, weather } = state;
      put('grid', power.restricted
        ? 'Limite di rete attivo a ' + mw(weather.limit) + ' · potenza limitata ' + mw(power.curtailedMw)
        : 'Setpoint di rete ' + mw(weather.limit) + ' · nessuna limitazione attiva');
      element('sector-table').innerHTML = power.signals.map(signal => `
        <tr><th scope="row">${signal.id}</th><td>${signal.inverter}</td><td>${mw(signal.ac)}</td><td>${mw(signal.expected)}</td>
        <td><span class="flag ${signal.quality === 'missing' || signal.alarm ? 'warn' : 'ok'}">${signalStatus(signal)}</span></td></tr>`
      ).join('');
      const sources = [
        [annual ? 'Contatore virtuale' : 'Contatore al punto di connessione', mw(power.exported) + ' di potenza immessa'],
        ['Inverter con una lettura', state.productionFreshness],
        [annual ? 'Meteo del gemello' : 'Meteo e sensori sui moduli', integerFormat.format(weather.poa) + ' W/m² · ' + decimalFormat.format(weather.air) + ' °C aria · ' + decimalFormat.format(weather.module) + ' °C moduli'],
        [annual ? 'Raffica modellata' : 'Raffica e previsione locale', annual ? decimalFormat.format(weather.gust) + ' m/s' : decimalFormat.format(weather.gust) + ' / ' + decimalFormat.format(weather.forecastGust) + ' m/s'],
        [annual ? 'Distribuzione oraria della pioggia modellata' : 'Precipitazioni locali', decimalFormat.format(weather.rain) + ' mm/h'],
        ['Setpoint dal controllore di impianto', mw(weather.limit)],
        ['Telemetria della flotta', state.fleet.length + ' unità aggiornate'],
        ['Rapporti d’ispezione', state.evidence.reported ? state.evidence.reported + ' filari con riscontro' : 'In attesa dei RoboClean'],
        ['Qualità del flusso inverter', state.counts.gaps + ' campioni con un inverter assente / ' + state.counts.observed + ' campioni'],
      ];
      element('streams').innerHTML = sources.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
      paintProduction();
    }

    function renderFleet() {
      element('fleet-detail').innerHTML = fleetCards(true);
      if (!demo) {
        put('reports-heading', 'Missioni registrate');
        element('reports').innerHTML = state.reports.map(report => `
          <article class="ticket"><header><h3>${html(report.missionId)} · ${html(report.unitId)}</h3><span class="flag">${html(report.status)}</span></header>
          <small>${html(report.source)} · ${when(report.minute)}</small><p>${html(report.mode)} · ${shown(report.rows, ' filari assegnati')}</p></article>
        `).join('') || '<p class="context">Nessuna missione disponibile per questo impianto</p>';
        return;
      }
      const ticket = state.cases.find(item => item.id === (annual ? state.job?.id : 'RESA-01'));
      put('plan-status', ticket ? ticket.status + ' · ' + ticket.reason : 'In attesa del triage');
      put('plan-rows', state.cleaned.size + ' / 16');
      put('plan-area', integerFormat.format(state.cleaned.size * rowAreaSqm) + ' m²');
      put('plan-wind', decimalFormat.format(state.weather.gust) + ' m/s');
      element('reports').innerHTML = state.reports.slice().reverse().map(report => `
        <article class="ticket">
          <header><h3>${report.missionId} · ${report.unitId}</h3><span class="flag ${report.outcome && report.outcome !== 'completata' ? 'warn' : 'ok'}">${report.outcome && report.outcome !== 'completata' ? 'Missione parziale' : 'Ricevuto'}</span></header>
          <small>${report.ticketId} · ${when(report.minute)} · ${report.reportId ? 'Rapporto di bordo simulato' : report.kind === 'inspect' ? 'Ispezione' : 'Pulizia DRY'}</small>
          <p>${report.rows} filari · ${report.rowIds.length ? html(report.rowIds.join(', ')) + ' · ' : ''}${report.missionKwh == null ? 'Consumo non disponibile' : numberFormat.format(report.missionKwh) + ' kWh'} · batteria ${shown(report.battery, ' %')}</p>
        </article>`).join('') || '<p class="context">In attesa dei rapporti RoboClean</p>';
    }

    function renderTriage() {
      const jobs = annual ? new Map(state.annual.jobs.map(job => [job.id, job])) : new Map();
      const work = workPanel ? state.annual.payload.work : null;
      // La Manutenzione si apre sullo stesso giorno e sulla stessa ora della Cabina: in pilota quella vera, in simulazione
      // quella simulata; nel collaudo resta il collegamento fisso.
      if (annual && !state.annual.calendar.replay) {
        const { href, label } = window.SolarOakCabinaAnno.maintenanceLink(state.annual, Boolean(workPanel));
        Object.assign(element('manutenzione-link'), { href, textContent: label });
      }
      const reference = annual ? linkedTicket() : null;
      workPanel?.sync(work, state.annual?.payload.agenda);
      renderTicketPanel('ticket-list', state.cases.slice().sort((a, b) => {
        return (b.id === reference) - (a.id === reference) || (a.status === 'Chiuso') - (b.status === 'Chiuso') || b.priority - a.priority;
      }).map(item => `
        <article class="ticket"${item.id === reference ? ' data-selected="true"' : ''}${annual ? ` data-ticket-ref="${html(item.id)}" tabindex="-1"` : ''}>
          <header><h3>${ticketTitle(item)}</h3><span class="flag ${item.status === 'Chiuso' ? 'ok' : 'warn'}">${html(item.status)}</span></header>
          <small>${demo ? 'Settore ' : ''}${html(item.area)} · ${item.priority === 3 ? 'Priorità alta' : item.priority === 2 ? 'Priorità media' : 'Priorità bassa'}${item.owner ? ' · ' + html(item.owner) : ''} · ${when(item.changed)}${item.source ? ' · ' + html(item.source) : ''}</small>
          <p>${html(item.reason)}</p>
          ${workPanel ? `<p class="ticket-ownership">${work === null ? 'Assegnazione temporaneamente non disponibile' : work?.[item.id]?.claimed ? 'In carico a ' + html(work[item.id].owner) : 'Da prendere in carico'}</p>` : ''}
          <div class="ticket-list-actions">
            ${workPanel ? `<button class="subtle" type="button" data-work-ticket="${html(item.id)}" aria-controls="gestione-ticket" aria-expanded="${workPanel.selected === item.id}" aria-label="Gestisci ticket ${html(item.id)}">Gestisci ticket</button>` : ''}
            ${jobs.has(item.id) ? `<a class="scheda-link intervention-link" href="${html(cabinaLink('#scheda-verifica', item.id, item.area))}">Apri scheda intervento <span class="scheda-sr">${html(item.id)}</span>${arrowIcon}</a>` : ''}
            ${item.id === reference ? `<a class="scheda-link" href="${html(cabinaLink('#mappa', null, item.area))}">Torna al settore ${html(item.area)}</a>` : ''}
          </div>
        </article>`).join('') || (state.incidentsAvailable ? '<p>Nessun incidente aperto</p>' : '<p class="context">Stato incidenti non disponibile</p>'));
    }

    let lastEvents, lastEventMarkup;
    function renderLog() {
      const events = state.events;
      if (events === lastEvents) return;
      lastEvents = events;
      const list = element('event-list');
      const active = document.activeElement;
      const activeKey = list.contains(active) && active.closest('details')?.dataset.eventKey;
      const expanded = new Set(Array.from(list.querySelectorAll('details[open]'), node => node.dataset.eventKey));
      const markup = events.slice().reverse().map(event => {
        const key = String(event.id ?? JSON.stringify([event.minute, event.title, event.ticket, event.missionId, event.actor]));
        const fields = [
          ['Origine', event.source], ['Chi è intervenuto', event.actor], ['Settore', event.sector],
          ['Ticket', event.ticket], ['Missione', event.missionId], ['Filari trattati', event.rows],
        ].filter(([, value]) => value !== undefined && value !== null && value !== '');
        const details = fields.map(([name, value]) => `<div><dt>${name}</dt><dd>${html(value)}</dd></div>`).join('');
        const view = state.annual;
        const canLink = view && (workPanel ? /^(RESA-\d{2,3}|INV-\d{3}|TRK-\d{3}|SFA-\d{3})$/ : /^RESA-\d{2,3}$/).test(event.ticket);
        const ticket = canLink && window.SolarOakAnno.calendarHref(location.pathname + location.search, view, event.ticket)
          + (workPanel ? '#gestione-ticket' : '#scheda-verifica');
        const context = [event.missionId || event.ticket, event.sector && 'Settore ' + event.sector].filter(Boolean).join(' · ');
        return `<li><details data-event-key="${html(key)}"><summary>
          <time>${when(event.minute)}</time><span class="event-heading"><strong>${html(event.title)}</strong>${context ? '<small>' + html(context) + '</small>' : ''}</span>
          </summary><div class="event-detail"><p>${html(event.detail || 'Il registro non riporta una motivazione per questo evento.')}</p>
          ${details ? '<dl>' + details + '</dl>' : ''}
          ${ticket ? '<a class="scheda-link" href="' + html(ticket) + '">' + (workPanel ? 'Apri ticket ' : 'Apri verifica di ') + html(event.ticket) + '</a>' : ''}
          </div></details></li>`;
      }).join('') || '<li><p>Nessun evento disponibile per questo turno.</p></li>';
      if (markup === lastEventMarkup) return;
      lastEventMarkup = markup;
      list.innerHTML = markup;
      for (const row of list.querySelectorAll('details')) {
        row.open = expanded.has(row.dataset.eventKey);
        if (activeKey === row.dataset.eventKey) (row.querySelector(active.matches('a') ? 'a' : 'summary') || row.querySelector('summary')).focus({ preventScroll: true });
      }
    }

    function renderOutcome() {
      if (annual) {
        const reference = linkedTicket();
        const markup = window.SolarOakVerifica.markup(state.annual, reference, 'cabina');
        const ticket = state.cases.find(item => item.id === reference);
        const back = element('outcome-back');
        back.hidden = !ticket;
        if (ticket) {
          back.href = cabinaLink(ticketHash, ticket.id, ticket.area);
          back.textContent = 'Torna al ticket ' + ticket.id;
        }
        if (markup !== lastSheet) {
          element('cabina-verifica-content').innerHTML = markup;
          lastSheet = markup;
        }
        return;
      }
      const proof = state.evidence;
      if (!demo) {
        put('outcome-label', 'Registro operativo del sito');
        put('outcome-status', proof ? 'Verifiche registrate. Dati di resa per gruppi non disponibili in questa vista.' : 'Evidenze di verifica non disponibili');
        element('operational-outcome').innerHTML = proof ? [
          ['Decisioni', proof.total], ['Verificate', proof.checked], ['Confermate', proof.confirmed],
        ].map(([label, count]) => `<div><dt>${label}</dt><dd>${shown(count)}</dd></div>`).join('') : '';
        return;
      }
      put('outcome-status', proof.confirmed ? (proof.gain > .001 ? 'Recupero verificato nel modello' : 'Beneficio incrementale sotto soglia') : proof.verifiedMinutes ? 'Confronto in corso' : 'In attesa delle condizioni di confronto');
      put('before-treated', percent(proof.before?.treated));
      put('before-control', percent(proof.before?.control));
      put('after-treated', percent(proof.after?.treated));
      put('after-control', percent(proof.after?.control));
      put('gain', proof.confirmed ? (proof.gain >= 0 ? '+' : '') + decimalFormat.format(proof.gain * 100) + ' pp' : 'In attesa');
      const awaitingProof = state.cases.some(item => item.id === 'RESA-01' && item.status === 'Da verificare');
      put('recovered', proof.confirmed ? kwh(proof.recoveredKwh) : awaitingProof ? 'In verifica' : 'In attesa');
      put('verified', decimalFormat.format(proof.beforeMinutes) + ' / ' + decimalFormat.format(proof.verifiedMinutes) + ' min');
      put('forecast-energy', kwh(proof.forecastKwh));
      put('forecast-cost', amountFormat.format(state.options.missionCost));
      put('forecast-net', proof.forecastNet == null ? 'In attesa' : amountFormat.format(proof.forecastNet));
    }

    function canvasSize(canvas) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return null;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      return { ctx, w, h };
    }

    const terrain = document.createElement('canvas');
    let terrainKey;

    function paintPark() {
      const canvas = canvasSize(park);
      if (!canvas) return;
      const { ctx: front, w, h } = canvas;
      const { power, weather } = state;
      const night = demo && weather.poa < 5;
      const extent = demo ? bounds : state.bounds;
      if (!extent) {
        front.fillStyle = palette.mapEnd;
        front.fillRect(0, 0, w, h);
        front.fillStyle = palette.muted; front.font = '14px system-ui'; front.textAlign = 'center';
        front.fillText('Geometria del sito non disponibile', w / 2, h / 2);
        return;
      }

      const [left, north, right, south] = extent;
      const corner = [[left, north], [right, north], [right, south], [left, south]];
      const view = ([x, y]) => plan ? [x, y] : [.86 * x - .67 * y, .34 * x + .49 * y];
      const projected = corner.map(view);
      const minX = Math.min(...projected.map(p => p[0])), maxX = Math.max(...projected.map(p => p[0]));
      const minY = Math.min(...projected.map(p => p[1])), maxY = Math.max(...projected.map(p => p[1]));
      const zoom = Math.min((w - 26) / (maxX - minX), (h - 37) / (maxY - minY));
      const project = (point, height = 0) => {
        const [x, y] = view(point);
        return [w / 2 + (x - (minX + maxX) / 2) * zoom,
          h / 2 + (y - (minY + maxY) / 2 - (plan ? 0 : height)) * zoom];
      };
      const quad = (x, y, dx, dy, z = 0) => [[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy]].map(p => project(p, z));

      // The field changes on a new sample or selection. The moving markers are drawn separately.
      const key = demo ? [w, h, park.width, park.height, plan, night, selected,
        palette.mapStart, palette.mapEnd, power.signals.map(signal => [signal.alarm, signal.quality]),
        [...state.cleaned], annual ? [...state.control] : 'legacy', annual ? [state.protection, ...state.stuck] : ''].join('|') : null;
      if (!demo || key !== terrainKey) {
        terrainKey = key;
        sectorHits = [];
        terrain.width = park.width;
        terrain.height = park.height;
        const ctx = terrain.getContext('2d', { alpha: false });
        ctx.setTransform(terrain.width / w, 0, 0, terrain.height / h, 0, 0);
        ctx.lineJoin = 'round';
        const path = points => {
          ctx.beginPath();
          points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        };
        const shape = (points, fill, stroke, width = 1) => {
          path(points);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
          if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
        };
        const line = (points, color, width = 1) => {
          path(points);
          ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
        };
        const gradient = (x, y, x2, y2, from, to) => {
          const fill = ctx.createLinearGradient(x, y, x2, y2);
          fill.addColorStop(0, from);
          fill.addColorStop(1, to);
          return fill;
        };
        const ellipse = (x, y, rx, ry, fill) => {
          ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = fill; ctx.fill();
        };
        ctx.fillStyle = gradient(0, 0, w, h, palette.mapStart, palette.mapEnd);
        ctx.fillRect(0, 0, w, h);

        const top = corner.map(p => project(p));
        const base = corner.map(p => project(p, -9));
        ctx.save();
        ctx.shadowColor = palette.mapShadow;
        ctx.shadowBlur = 20;
        ctx.shadowOffsetY = 8;
        shape(base, '#253f34');
        ctx.restore();
        if (!plan) {
          shape([top[1], top[2], base[2], base[1]], '#48634d');
          shape([top[2], top[3], base[3], base[2]], '#354c3d');
        }
        shape(top, night ? '#3b5445' : '#879d65', night ? '#719077' : '#afbd8e');

        if (demo) {
          shape(quad(9, 10, 356, 307), gradient(0, 0, w, h, night ? '#526b50' : '#9fb77a', night ? '#405c4b' : '#7a9866'));
          const roads = [[18, 161, 341, 10], [126, 21, 9, 284], [238, 21, 9, 284], [244, 305, 113, 8]];
          for (const [x, y, dx, dy] of roads) {
            shape(quad(x, y, dx, dy), night ? '#777868' : '#c8bc9c');
            const horizontal = dx > dy;
            for (const offset of [.28, .72]) {
              const from = [x + (horizontal ? 0 : dx * offset), y + (horizontal ? dy * offset : 0)];
              const to = [from[0] + (horizontal ? dx : 0), from[1] + (horizontal ? 0 : dy)];
              line([project(from), project(to)], night ? '#9e9a8270' : '#e5d9bd9c', .7);
            }
          }

          const panels = gradient(0, 0, w * .7, h, night ? '#4c6790' : '#577e9f', night ? '#1e3551' : '#183a62');
          for (const [index, site] of sites.entries()) {
            const signal = power.signals[index];
            const picked = selected === site.id;
            const emphasis = picked ? '#ffda89' : signal.alarm ? '#ecaa92' : signal.quality === 'missing' ? '#ffce85' : null;
            const points = quad(site.x, site.y, site.width, site.depth);
            shape(points, night ? '#344e45' : '#728a5f', emphasis || (night ? '#5c765f' : '#94a778'), picked ? 2.5 : .8);
            for (const row of site.rows) {
              // Fila lungo il vettore a→b, spessore 3,5 sulla perpendicolare: per le file nord-sud
              // (a a nord, b a sud) verso est, dove stanno le due fasce.
              const length = Math.hypot(row.b[0] - row.a[0], row.b[1] - row.a[1]);
              const along = [(row.b[0] - row.a[0]) / length, (row.b[1] - row.a[1]) / length];
              const at = (part, offset) => [row.a[0] + along[0] * length * part + along[1] * offset,
                row.a[1] + along[1] * length * part - along[0] * offset];
              const cleaned = state.cleaned.has(row.id);
              const control = annual ? state.control.has(row.id) : row.control;
              // Una fila ferma resta ambra anche in protezione: non è andata in posizione di protezione con le altre.
              const stuck = annual && state.stuck.has(row.id);
              const stowed = annual && state.protection;
              // Piatte: il tracker ruota durante il giorno, un'inclinazione fissa mostrerebbe un angolo falso.
              const face = (part, offset) => project(at(part, offset), 2.4);
              const rail = [face(0, 0), face(1, 0), face(1, 3.5), face(0, 3.5)];
              shape([[0, 0], [1, 0], [1, 3.5], [0, 3.5]].map(([part, offset]) => {
                const [x, y] = at(part, offset);
                return project([x + 1.2, y + 1.5]);
              }), '#183a3065');
              shape(rail, stuck ? '#f0b25a' : stowed ? '#b7c6d2' : cleaned ? '#60bc98' : control ? '#82b9db' : panels,
                night ? '#718ba170' : '#a9c3d292', .7);
              if (zoom >= .62) {
                for (let module = 1; module < 10; module++) {
                  line([face(module / 10, 0), face(module / 10, 3.5)], '#adc5d74a', .6);
                }
                if (zoom > 1.1) line([face(0, 1.75), face(1, 1.75)], '#d5e3ed3c', .55);
              }
            }
            // Le file nord-sud occupano tutta la larghezza: l'etichetta sta appena fuori dal bordo nord, nell'angolo
            // nord-est, e si rimpicciolisce con lo zoom, così non tocca la testa della colonna 9 nemmeno su schermo stretto.
            const label = project([site.x + 97, site.y - 10], 3);
            const radius = Math.max(8, Math.min(11.5, zoom * 6.4));
            sectorHits.push({ id: site.id, x: label[0], y: label[1], points });
            ellipse(...label, radius, radius, emphasis || '#152a3e');
            ctx.fillStyle = emphasis ? '#172a3c' : '#f0f5fa';
            ctx.font = '700 ' + Math.round(radius * .95) + 'px Instrument Sans, system-ui';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(site.id, ...label);
          }

          function building(x, y, dx, dy, height, roof) {
            const foot = quad(x, y, dx, dy);
            const ceiling = quad(x, y, dx, dy, height);
            shape(quad(x + 3, y + 3, dx, dy), '#1a30285c');
            if (!plan) {
              shape([foot[1], foot[2], ceiling[2], ceiling[1]], '#627e89');
              shape([foot[2], foot[3], ceiling[3], ceiling[2]], '#98aeb2');
              line([project([x + dx * .7, y + dy], 1), project([x + dx * .7, y + dy], height * .64)], '#425b68', 1.4);
            }
            shape(ceiling, roof, '#6e8992', .7);
            if (dx >= 14 && zoom > .7) {
              line([project([x + 2, y + dy / 2], height), project([x + dx - 2, y + dy / 2], height)], '#f3f9fa9f', 1);
            }
          }
          shape(quad(263, 184, 91, 54), night ? '#647576' : '#aab8ac', '#718b7d99');
          building(270, 196, 35, 20, 15, '#d9e5e5');
          building(307, 191, 14, 17, 10, '#a8c0ca');
          building(326, 191, 15, 17, 9, '#d0deda');
          for (const [x, y] of homes) building(x - 4, y - 3, 8, 6, 2, '#718d92');
          for (const [index, site] of sites.entries()) {
            // Cabina di settore nel margine nord, staccata dalla testa della prima colonna di file.
            building(site.x + 4, site.y + 1, 10, 6, 5, power.signals[index].alarm ? '#eeae98' : '#b4c8c5');
          }
          const trees = Array.from({ length: 18 }, (_, i) => [16 + 19 * i, 10 + (i % 3) * 2])
            .concat(Array.from({ length: 13 }, (_, i) => [9 + (i % 4) * 2, 27 + 23 * i]),
              [[270, 269], [297, 284], [297, 268], [310, 280], [344, 256], [359, 271], [355, 92], [359, 116], [356, 147]]);
          for (const [i, [x, y]] of trees.entries()) {
            const [sx, sy] = project([x, y], 5);
            const size = zoom * (3.3 + (i % 4) * .27);
            ellipse(sx + 3 * zoom, sy + 3 * zoom, size * 1.35, size * .53, '#1e382947');
            ellipse(sx, sy, size, size * 1.35, night ? '#32644d' : '#3e7050');
            ellipse(sx - size * .25, sy - size * .29, size * .64, size * .91, night ? '#538464' : '#62936a');
          }
        } else {
          for (const row of state.rows) {
            line([project(row.a, 1), project(row.b, 1)],
              row.status === 'difetto' ? '#ffad91' : row.status?.startsWith('pulito') ? '#a5ebc7' : '#274d72',
              Math.max(1, Math.min(4, zoom * 2)));
          }
        }
      }
      front.drawImage(terrain, 0, 0, w, h);
      if (annual && state.protection) {
        front.save();
        front.font = '700 12px Instrument Sans, system-ui';
        const text = 'Protezione grandine';
        const width = front.measureText(text).width + 16;
        front.beginPath(); front.roundRect(w / 2 - width / 2, 8, width, 20, 5);
        front.fillStyle = '#142a3f'; front.fill();
        front.strokeStyle = '#b7c6d2'; front.lineWidth = 1; front.stroke();
        front.fillStyle = '#d9e5ee'; front.textAlign = 'center'; front.textBaseline = 'middle';
        front.fillText(text, w / 2, 18.5);
        front.restore();
      }

      const units = state.fleet.filter(unit => Number.isFinite(unit.x) && Number.isFinite(unit.y))
        .map(unit => ({ unit, position: project([unit.x, unit.y], 2) }));
      for (const [i, { unit, position: [x, y] }] of units.entries()) {
        const color = mapRobotColors[i % mapRobotColors.length];
        const alert = unit.phase.startsWith('Sospeso') || unit.phase === 'Emergenza';
        const nearRobot = units.some((other, j) => i !== j && Math.hypot(x - other.position[0], y - other.position[1]) < 28);
        const sign = i % 2 ? 1 : -1;
        const cx = Math.max(15, Math.min(w - 15, x + (nearRobot ? sign * 10 : 0)));
        const cy = Math.max(12, y - 12);
        front.save();
        front.fillStyle = '#142a3f'; front.strokeStyle = color;
        front.lineWidth = 1.3;
        front.beginPath(); front.moveTo(x, y); front.lineTo(cx, cy + 6); front.stroke();
        front.beginPath(); front.arc(x, y, 2.6, 0, Math.PI * 2); front.fill(); front.stroke();
        front.beginPath(); front.roundRect(cx - 10.5, cy - 4, 21, 11, 3); front.fill(); front.stroke();
        front.beginPath(); front.moveTo(cx - 8, cy - 3); front.lineTo(cx - 5, cy - 7);
        front.lineTo(cx + 5, cy - 7); front.lineTo(cx + 8, cy - 3); front.closePath();
        front.fillStyle = alert ? '#db9272' : '#dcecf2'; front.fill();
        front.fillStyle = color;
        front.fillRect(cx - 7, cy + 2, 4, 1.6); front.fillRect(cx + 3, cy + 2, 4, 1.6);
        const compactId = unit.id.match(/RoboClean (\d+)$/)?.[1];
        const label = (w < 470 && compactId ? 'RC ' + compactId : unit.id)
          + (!demo && unit.source === 'Simulato' ? ' · sim.' : '');
        front.font = '700 11px Instrument Sans, system-ui';
        const width = front.measureText(label).width + 10;
        const labelX = Math.max(2, Math.min(w - width - 2, cx + (sign < 0 ? -width - 13 : 13)));
        front.beginPath(); front.roundRect(labelX, cy - 8, width, 16, 4);
        front.fillStyle = '#142a3f'; front.fill();
        front.fillStyle = color; front.textAlign = 'left'; front.textBaseline = 'middle';
        front.fillText(label, labelX + 5, cy + .5);
        front.restore();
      }
    }

    function paintProduction() {
      const canvas = canvasSize(chart);
      if (!canvas) return;
      const { ctx, w, h } = canvas;
      const margin = { top: 15, right: 12, bottom: 28, left: 36 };
      const samples = demo ? state.history : state.production;
      ctx.clearRect(0, 0, w, h);
      if (!samples.length) {
        ctx.font = '14px system-ui'; ctx.fillStyle = palette.muted; ctx.textAlign = 'center';
        ctx.fillText('Serie di produzione non disponibile', w / 2, h / 2);
        return;
      }
      const at = point => demo ? point.minute : point.at;
      const start = at(samples[0]), end = Math.max(start + (annual ? 900000 : demo ? 15 : 86400000), at(samples.at(-1)));
      const x = t => margin.left + (t - start) / (end - start) * (w - margin.left - margin.right);
      const tickSize = demo ? 1 : Math.max(1, Math.ceil(Math.max(...samples.map(point => point.mwh)) / 5));
      const y = p => h - margin.bottom - p / (5 * tickSize) * (h - margin.top - margin.bottom);
      ctx.font = '11px system-ui'; ctx.fillStyle = palette.muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      for (let tick = 0; tick <= 5; tick++) {
        const value = tick * tickSize;
        ctx.beginPath(); ctx.moveTo(margin.left, y(value)); ctx.lineTo(w - margin.right, y(value));
        ctx.strokeStyle = palette.line; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillText(value, margin.left - 6, y(value));
      }
      ctx.fillText(demo ? 'MW' : 'MWh', margin.left - 8, 6);
      ctx.textAlign = 'center';
      for (let i = 0; i < 4; i++) {
        const t = start + (end - start) * (i + .24) / 3.48;
        ctx.fillText(annual ? window.SolarOakAnno.short.format(t) : demo ? when(t) : realDate.format(t), x(t), h - 12);
      }
      const series = demo ? [['expected', palette.blue], ['exported', palette.mint]] : [['mwh', palette.mint]];
      for (const [field, color] of series) {
        ctx.beginPath();
        samples.forEach((point, i) => {
          const from = at(point);
          if (!i || (!demo && from - at(samples[i - 1]) > 86400000)) ctx.moveTo(x(from), y(point[field]));
          else ctx.lineTo(x(from), y(point[field]));
        });
        ctx.setLineDash(field === 'expected' ? [5, 4] : []);
        ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
      }
      ctx.setLineDash([]);
      if (!demo) for (const point of samples) {
        ctx.beginPath(); ctx.arc(x(at(point)), y(point.mwh), 2, 0, Math.PI * 2);
        ctx.fillStyle = palette.mint; ctx.fill();
      }
    }

    let lastReadingsView;
    function renderReadings() {
      if (!readingsEnabled) return;
      const view = state.annual;
      if (lastReadingsView?.day === view.day && lastReadingsView.count === view.count
        && lastReadingsView.stale === view.stale && lastReadingsView.waiting === view.waiting) return;
      lastReadingsView = view;
      const { esc, when: dateTime, short } = window.SolarOakAnno;
      const { at, intervalMinutes, groups } = window.SolarOakFontiCabina.virtualReadings(view, sites);
      put('fonti-campione', 'Gemello digitale di Fossano · Campione simulato ' + dateTime(at) + ' · ogni ' + intervalMinutes + ' min');
      const connection = view.stale ? 'Aggiornamento in attesa. Le letture si riferiscono all’ultimo campione disponibile.'
        : view.waiting ? 'Caricamento della giornata successiva.' : '';
      put('fonti-stato', connection);
      element('fonti-stato').hidden = !connection;
      const list = element('fonti-elenco');
      const expanded = new Set([...list.querySelectorAll('details[open]')].map(node => node.dataset.group));
      const focusedGroup = list.contains(document.activeElement) ? document.activeElement.closest('details')?.dataset.group : null;
      list.innerHTML = groups.map(group => {
        const missing = group.readings.filter(reading => reading.value === null).length;
        const status = missing === 0 ? 'Letture presenti' : missing === 1
          ? '1 lettura mancante nel campione' : missing + ' letture mancanti nel campione';
        const gaps = group.readings.reduce((sum, reading) => sum + reading.gaps.reduce((count, gap) => count + gap.count, 0), 0);
        const readings = group.readings.map(reading => {
          const absent = reading.value === null;
          const latest = reading.latest === null ? 'In attesa della prima lettura' : 'Ultima valida alle ' + short.format(reading.latest);
          return '<li><span>' + esc(reading.label) + '</span><strong' + (absent ? ' class="reading-missing"' : '') + '>'
            + esc(absent ? 'Mancante' : shown(reading.value, ' ' + reading.unit)) + '</strong><small>'
            + esc(absent ? latest : 'Ricevuta nel campione') + '</small></li>';
        }).join('');
        const periods = group.readings.filter(reading => reading.gaps.length).map(reading =>
          '<li><strong>' + esc(reading.label) + '</strong> · ' + esc(reading.gaps.map(gap => gap.count === 1
            ? short.format(gap.from) : short.format(gap.from) + '–' + short.format(gap.through)).join(', ')) + '</li>').join('');
        const history = gaps ? '<details data-group="' + group.id + '"' + (expanded.has(group.id) ? ' open' : '') + '>'
          + '<summary>' + gaps + (gaps === 1 ? ' lettura mancante nella giornata' : ' letture mancanti nella giornata') + '</summary><ul>'
          + periods + '</ul></details>' : '';
        const update = group.latest === null ? 'In attesa della prima lettura' : 'Ultimo aggiornamento ' + dateTime(group.latest);
        return '<section class="reading-group" aria-label="' + esc(group.title) + '"><header><div><h3>' + esc(group.title)
          + '</h3><p>' + esc(group.source + ' · ' + update) + '</p></div><span class="' + (missing ? 'reading-missing' : 'reading-current')
          + '">' + status + '</span></header>'
          + '<ul class="reading-values">' + readings + '</ul>' + history + '</section>';
      }).join('');
      if (focusedGroup) list.querySelector('details[data-group="' + CSS.escape(focusedGroup) + '"] summary')?.focus({ preventScroll: true });
    }

    const renderers = {
      overview(open) { renderOverview(open); paintPark(); },
      energy: renderEnergy,
      fleet: renderFleet,
      triage: renderTriage,
      agenda() { agenda?.(state.annual); },
      log: renderLog,
      outcome: renderOutcome,
      readings: renderReadings,
    };
    function render(all = false) {
      const open = renderStatus();
      if (all) {
        for (const draw of Object.values(renderers)) draw(open);
      } else renderers[page]?.(open);
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    function tick() {
      const now = performance.now();
      const priorTurn = state?.turn;
      state = source.read(now);
      const newTurn = state.turn !== priorTurn;
      if (newTurn || now - lastUpdate >= 450) {
        render();
        lastUpdate = now;
      } else if (page === 'overview' && now - lastPaint >= (reducedMotion.matches ? 150 : 38)) {
        paintPark();
        lastPaint = now;
      }
      frame = requestAnimationFrame(tick);
    }
    function resize() {
      if (page === 'overview') paintPark();
      if (page === 'energy') paintProduction();
    }
    function recolor() {
      palette = themeColors();
      resize();
    }
    function refresh(all = false) {
      state = source.read(demo ? performance.now() : Date.now());
      render(all);
    }
    function openLinkedScreen() {
      const selectedTicket = linkedTicket();
      const link = Object.keys(hashes).find(name => hashes[name] === location.hash);
      if (link && link !== 'triage' && link !== 'outcome') {
        if (navigation.some(button => button.dataset.page === link && !button.hidden)) {
          show(link);
          if (link === 'overview') element('mappa').scrollIntoView({ block: 'start' });
        }
        return;
      }
      if (location.hash === '#triage' || (workPanel && selectedTicket && location.hash === '#gestione-ticket')) {
        show('triage');
        if (location.hash === '#gestione-ticket') workPanel.select(selectedTicket);
        else if (selectedTicket) {
          const card = element('ticket-list').querySelector('[data-ticket-ref="' + CSS.escape(selectedTicket) + '"]');
          card?.focus();
        }
      } else if (selectedTicket || link === 'outcome') {
        show('outcome');
        if (location.hash === '#scheda-verifica') element('outcome-title').focus();
        if (workPanel && selectedTicket && !state.annual.jobs.some(job => job.id === selectedTicket || job.mission === selectedTicket)) {
          void source.work.refresh();
        }
      }
    }
    window.addEventListener('resize', resize);
    window.addEventListener('solaroak-tema', recolor);
    if (annual) window.addEventListener('hashchange', openLinkedScreen);
    if (demo) tick();
    else refresh();
    if (annual) openLinkedScreen();
    const observationTimer = demo ? null : setInterval(refresh, 1000);
    return {
      refresh,
      show,
      destroy() {
        workPanel?.destroy();
        handover?.destroy();
        trials?.destroy();
        historyView?.destroy();
        cancelAnimationFrame(frame);
        if (observationTimer !== null) clearInterval(observationTimer);
        window.removeEventListener('resize', resize);
        window.removeEventListener('solaroak-tema', recolor);
        if (annual) window.removeEventListener('hashchange', openLinkedScreen);
        root.replaceChildren();
      },
    };
  }
  window.SolarOakVistaCabina = { mount };
})();
