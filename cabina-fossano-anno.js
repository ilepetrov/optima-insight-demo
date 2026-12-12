(() => {
  const api = window.SolarOakAnno;
  const { sites, homes } = window.SolarOakDemo;
  const names = ['RoboClean 01', 'RoboClean 02'];
  const phases = { TRANSFER: 'Trasferimento', DEPLOY: 'Preparazione', CLEAN: 'Pulizia', RETRACT: 'Ritiro',
    RIENTRO: 'Rientro', RIFORNIMENTO: 'Rifornimento', STOW: 'Fermo', EMERGENZA: 'Emergenza' };

  const decimal = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
  // un valore che manca si dichiara, non diventa 0
  const measure = (value, unit) => value == null ? 'non misurato' : decimal.format(value) + (unit === '°' ? '' : ' ') + unit;
  const origin = 'Gemello digitale di Fossano (simulazione)';

  // Casi ed eventi della manutenzione. La vista arriva dal calendario della Cabina e manca per il cliente:
  // senza, non si inventa niente. L'area è il settore del ticket; fuori dai settori (il perimetro) resta il suo nome.
  // Una lista che manca non deve fermare il disegno della Cabina (regola 4): niente casi da quella lista.
  function maintenanceOf(view, end) {
    const maintenance = view.payload.maintenance;
    const cases = [], events = [];
    if (!maintenance) return { cases, events, stuck: new Set(), protection: false };
    const areaOf = point => sites.find(site => site.rows.some(row => point === 'Fila ' + row.id)
      || point.startsWith('Settore ' + site.id + ' '))?.id ?? point;
    const kinds = { inclinazione: { label: 'Fila ferma', priority: 3 }, sfalcio: { label: 'Erba oltre soglia', priority: 1 } };
    for (const ticket of maintenance.ticket ?? []) {
      const kind = kinds[ticket.tipo];
      if (!kind) continue;
      const opened = Date.parse(ticket.aperto_il);
      const read = ticket.rilevazione || {};
      const reason = ticket.tipo === 'inclinazione'
        ? ticket.punto + ' ferma a ' + measure(read.valore, '°') + ' mentre il sole chiede ' + measure(read.riferimento, '°') + '.'
        : ticket.punto + ': erba a ' + measure(read.valore, 'cm') + ', soglia ' + measure(read.soglia, 'cm') + '.';
      if (ticket.chiuso_il === null) cases.push({ id: ticket.id, label: kind.label, area: areaOf(ticket.punto), owner: 'Cabina',
        priority: kind.priority, status: 'Aperto', changed: opened, reason });
      if (opened >= view.day.start && opened <= end) events.push({ minute: opened, title: kind.label, detail: reason,
        actor: 'Cabina', ticket: ticket.id, sector: areaOf(ticket.punto), source: origin });
    }
    let protection = false;
    for (const hail of maintenance.grandine ?? []) {
      const warned = Date.parse(hail.avviso_il);
      const ended = hail.protezione_al === null ? null : Date.parse(hail.protezione_al);
      if (hail.protezione_dal !== null && ended === null) protection = true;
      if (warned >= view.day.start && warned <= end) events.push({ minute: warned, title: 'Protezione dalla grandine',
        detail: 'Avviso di grandine: le file vanno in posizione di protezione.', actor: 'Cabina', source: origin });
      if (ended !== null && ended >= view.day.start && ended <= end) events.push({ minute: ended, title: 'Protezione dalla grandine',
        detail: 'Fine della protezione: le file riprendono a inseguire il sole.', actor: 'Cabina', source: origin });
    }
    return { cases, events, stuck: new Set(maintenance.file_ferme || []), protection };
  }

  function operations(view) {
    const { sample, day, calendar, jobs, faults } = view;
    const end = Math.min(view.ledgerTime, day.end - 1);
    const job = jobs.findLast(item => item.stage.status !== 'Chiuso') || view.lastProof;
    const cases = jobs.map(item => ({ id: item.id, label: 'Perdita da sporco', area: sites[item.sector].id,
      owner: 'Cabina', priority: 2, status: item.stage.status, changed: item.stage.at, reason: item.stage.reason }));
    for (const fault of faults) cases.push({ id: fault.id, label: 'Riduzione di potenza inverter', area: sites[fault.sector].id,
      owner: 'O&M', priority: 3, status: fault.end <= end ? 'Chiuso' : 'In gestione', changed: fault.end <= end ? fault.end : fault.at,
      reason: fault.end <= end ? 'Potenza disponibile ripristinata.' : 'Verifica e ripristino affidati al manutentore.' });
    const events = jobs.flatMap(item => item.stages.filter(stage => stage.at <= end).map(stage => ({
      minute: stage.at, title: stage.status, detail: stage.reason, actor: 'Cabina', ticket: item.id, missionId: item.mission,
      sector: sites[item.sector].id, rows: stage.rows, source: 'Gemello digitale di Fossano (simulazione)',
    })));
    for (const fault of faults) {
      const trace = { ticket: fault.id, sector: sites[fault.sector].id, source: 'Gemello digitale di Fossano (simulazione)' };
      events.push({ ...trace, minute: fault.at, title: 'Potenza inverter ridotta', detail: 'La Cabina ha assegnato il ticket al manutentore.', actor: 'Cabina' });
      if (fault.end <= end) events.push({ ...trace, minute: fault.end, title: 'Ripristino inverter', detail: 'Ripristinata la potenza disponibile.', actor: 'Manutentore (O&M)' });
    }
    const reports = jobs.flatMap(item => {
      const ids = { missionId: item.mission, ticketId: item.id, sector: sites[item.sector].id, kind: 'clean' };
      if (item.board) return item.board.reports.filter(report => report.endedAt <= end)
        .map(({ reportId, unitId, rows, rowIds, missionKwh, battery, endedAt, outcome }) =>
          ({ ...ids, reportId, unitId, rows, rowIds, missionKwh, battery, minute: endedAt, outcome }));
      if (item.complete === null || item.complete > end) return [];
      return names.map((unitId, i) => ({ ...ids, unitId, rows: 8,
        rowIds: sites[item.sector].rows.slice(i * 8, (i + 1) * 8).map(row => row.id),
        missionKwh: 4.6, battery: item.reportBattery[i], minute: item.complete }));
    });
    for (const report of reports) {
      events.push({
        type: 'report', minute: report.minute, title: 'Rapporto di ' + report.unitId,
        detail: (report.outcome && report.outcome !== 'completata' ? 'Missione parziale.' : 'Missione conclusa.')
          + (report.rowIds.length ? ' Filari registrati: ' + report.rowIds.join(', ') + '.' : ''),
        actor: report.unitId, ticket: report.ticketId, missionId: report.missionId, sector: report.sector, rows: report.rows,
        source: report.reportId ? 'Software di bordo (simulazione)' : 'Gemello digitale di Fossano (simulazione)',
      });
    }
    const upkeep = maintenanceOf(view, end);
    cases.push(...upkeep.cases);
    events.push(...upkeep.events);
    events.sort((left, right) => left.minute - right.minute);
    const chosen = job ? sites[job.sector] : null;
    const finished = job?.verifiedAt != null && job.verifiedAt <= end;
    const expected = sample.expected / 250000;
    const exported = sample.export / 250000;
    const signals = sites.map((site, i) => ({ id: site.id, inverter: site.inverter, expected: expected / sites.length,
      ac: sample.missing === i ? null : sample.inverters[i] / 250000, alarm: sample.alarm === i,
      quality: sample.missing === i ? 'missing' : 'fresh' }));
    return {
      annual: view, job, cases, events, reports, stuck: upkeep.stuck, protection: upkeep.protection, turn: day.start, lastSample: view.ledgerTime, energy: view.today.export / 1000000,
      cleaned: new Set(job?.board ? job.board.rows.filter(row => row.at <= end).map(row => row.id)
        : chosen ? cleanedRows(chosen.rows, job.stage.rows) : []),
      control: new Set(chosen?.rows.slice(16).map(row => row.id) || []),
      power: { expected, exported, signals, restricted: sample.losses[2] > 0, curtailedMw: sample.losses[2] / 250000 },
      weather: { poa: sample.poa, air: sample.air, gust: sample.gust, module: sample.air + sample.poa * .024,
        rain: sample.rain, limit: sample.cap / 250000 },
      history: day.samples.slice(0, view.count + 1).map((row, i) => ({ minute: day.start + i * calendar.quarter,
        expected: row.expected / 250000, exported: row.export / 250000 })),
      counts: { observed: view.count, gaps: day.samples.slice(0, view.count).filter(row => row.missing !== -1).length },
      productionFreshness: (sample.missing === -1 ? '5' : '4') + ' / 5',
      evidence: { before: job?.before, after: finished ? job.after : null, gain: finished ? job.gain : null,
        confirmed: finished, recoveredKwh: finished ? job.verificationWh / 1000 : null,
        verifiedMinutes: finished ? 30 : 0, beforeMinutes: job ? 30 : 0,
        reported: job?.board ? reports.filter(report => report.missionId === job.mission).reduce((total, report) => total + report.rows, 0)
          : reports.length ? 16 : 0 },
    };
  }

  // Fila e posizione del RoboClean `unit` nel quarto d'ora di pulizia `pairs`, a `frac` del quarto d'ora.
  // Le otto file del robot sono quattro colonne (fila 2c a nord, 2c + 1 a sud, a→b verso sud): le percorre
  // a serpentina, verso sud nelle colonne pari e verso nord nelle dispari. La fine di una fila è a 3 m
  // dall'inizio della successiva, o a un passo fra colonne quando cambia colonna.
  function cleaningPoint(rows, unit, pairs, frac) {
    const column = unit * 4 + Math.floor(pairs / 2);
    const north = column % 2 === 1;
    const row = rows[2 * column + (north ? 1 - pairs % 2 : pairs % 2)];
    const t = north ? 1 - frac : frac;
    return { row, x: row.a[0] + (row.b[0] - row.a[0]) * t, y: row.a[1] + (row.b[1] - row.a[1]) * t };
  }

  // Le `count` file già pulite: per ogni RoboClean le prime delle sue otto, nell'ordine di cleaningPoint.
  // Si alternano i due robot, quindi le file sono sempre `count`.
  function cleanedRows(rows, count) {
    return Array.from({ length: count }, (_, n) => cleaningPoint(rows, n % 2, Math.floor(n / 2), 0).row.id);
  }

  function source(connection) {
    let last, state;
    return {
      mode: 'simulazione', annual: true,
      read(now) {
        const view = connection.frame(now);
        const key = view.day.date + '/' + view.count;
        if (key !== last) { state = operations(view); last = key; }
        const { sample, calendar, day } = view;
        const slot = Math.min(view.count, day.samples.length - 1);
        const frac = Math.max(0, Math.min(1, (view.at - day.start) / calendar.quarter - slot));
        const active = view.jobs.find(item => sample.job === item.order);
        const working = sample.working;
        const fleet = homes.map(([baseX, baseY], i) => {
          const report = state.reports.findLast(item => item.unitId === names[i]);
          const received = active?.board?.reports[i];
          const reading = received?.telemetry.findLast(point => point.at <= view.at);
          if (reading) {
            const arrived = received.endedAt <= view.at;
            return { id: names[i], x: reading.x, y: reading.y, row: arrived ? undefined : reading.row,
              phase: arrived ? (received.outcome === 'completata' ? 'In base' : 'Missione interrotta') : phases[reading.mode] || reading.mode,
              battery: reading.battery, missionId: active.mission, mode: 'Software di bordo in simulazione',
              used: arrived ? received.missionKwh : null, report };
          }
          const point = working && active ? cleaningPoint(sites[active.sector].rows, i, sample.pairs, frac) : null;
          const row = point?.row;
          const status = active?.stage.status;
          const phase = row ? 'Pulizia' : status?.startsWith('Sospeso') ? status : 'In base';
          return { id: names[i], x: point ? point.x : baseX, y: point ? point.y : baseY, phase, row: row?.id, missionId: active?.mission,
            battery: Math.min(100, sample.battery[i] + frac * (working ? -2.3 : 1.8)),
            mode: row ? 'Pulizia a secco' : 'Sosta', used: active ? sample.pairs * .575 : 0,
            report };
        });
        return { ...state, annual: view, fleet };
      },
    };
  }

  async function open({ token, onError } = {}) {
    const selection = new URLSearchParams(location.search);
    const replay = window.SolarOakTempoFossano.playbackOf(selection);
    const date = replay ? null : selection.get('giorno');
    const connection = await api.connect(async (day, signal) => {
      const params = new URLSearchParams();
      if (token) params.set('pilota', '1');
      if (replay) params.set('collaudo', replay);
      if (day) params.set('giorno', day);
      // l'ora vale solo con il giorno: il server la ignora altrimenti
      const hour = new URLSearchParams(location.search).get('ora');
      if (day && hour) params.set('ora', hour);
      const ticket = new URLSearchParams(location.search).get('ticket');
      if (ticket) params.set('ticket', ticket);
      const response = await fetch('/.netlify/functions/cabina-anno?' + params, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw Object.assign(new Error(data.error || 'Impossibile caricare il calendario di Fossano.'), { status: response.status });
      }
      return response.json();
    }, date, onError);
    async function operate(resource, ticket, change, signal, filters) {
      const params = new URLSearchParams({ [resource]: '1', ...filters });
      if (ticket) params.set('ticket', ticket);
      if (replay) params.set('collaudo', replay);
      const response = await fetch('/.netlify/functions/cabina-anno?' + params, {
        method: change ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, ...(change ? { 'Content-Type': 'application/json' } : {}) },
        body: change ? JSON.stringify(change) : undefined,
        signal: AbortSignal.any([signal, AbortSignal.timeout(11000)]),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || 'Gestione ticket temporaneamente non disponibile.'), { status: response.status });
      return data;
    }
    const work = token && !replay ? {
      request: (...args) => operate('gestione', ...args),
      plan: (...args) => operate('piano', ...args),
      refresh: connection.refresh,
    } : null;
    const handover = token && replay !== 'cl06' ? (change, signal) => operate('consegne', null, change, signal) : null;
    const trials = work && ((change, signal, filters) => operate('banco', null, change, signal, filters));
    const period = work && ((filters, signal) => operate('periodo', null, null, signal, filters));
    return { ...source(connection), access: connection.frame().payload.access, stop: connection.stop, work, handover, trials, period };
  }

  // Dalla Cabina pilota (pannello di gestione montato) la Manutenzione vera, con la stessa sessione; dalla
  // simulazione quella simulata, senza accesso. Giorno e ora seguono la Cabina.
  function maintenanceLink(view, pilota) {
    return { href: api.calendarHref('./manutenzione.html?da=cabina' + (pilota ? '' : '&modalita=simulazione'), view),
      label: pilota ? 'Manutenzione' : 'Manutenzione simulata' };
  }

  window.SolarOakCabinaAnno = { open, operations, cleaningPoint, cleanedRows, maintenanceLink };
})();
