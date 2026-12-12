(() => {
  const scenario = 'fossano-5mwp-v1';
  const clock = typeof module === 'undefined' ? window.SolarOakOrologioTurno : require('./orologio-turno.js');
  const { step, minuteAt, turnSeconds, position: turnPosition } = clock;
  const from = 15 * 60 + 32;
  const to = minuteAt(turnSeconds);
  const speedClean = .45;
  const speedTransfer = 1;
  const stopWind = 7.5;
  const reserve = 15;
  const capacityKwh = 25;
  const tariff = .09;
  const cleanRatio = .988;
  const soilRatio = .91;
  const controls = 4;
  const ratedMwp = 5;
  const rowLength = 57;
  const stripWidth = 1.956;
  // Passo fra le colonne di file del tracker (m): con due fasce da stripWidth dà il gcr di fossano-tracker.js.
  const rowPitch = 9.8;
  const rowAreaSqm = 2 * rowLength * stripWidth;
  const nominalInverter = .9;
  const nominalAc = nominalInverter * 5;
  const sites = [
    ['A', 'Nord-ovest', 27, 28], ['B', 'Nord', 139, 28], ['C', 'Nord-est', 251, 28],
    ['D', 'Sud-ovest', 27, 173], ['E', 'Sud', 139, 173],
  ].map(([id, name, x, y], sectorIndex) => {
    // File nord-sud a due a due: dieci colonne per settore, ognuna con una fila nella metà nord e una nella
    // metà sud, separate da un varco di 3 m. a è la testa nord, b quella sud; le due fasce stanno a est di a.
    const rows = Array.from({ length: 20 }, (_, i) => {
      const column = Math.floor(i / 2), half = i % 2;
      const a = [x + 5 + column * rowPitch, y + 13 + half * (rowLength + 3)];
      return {
        id: 'F' + String(sectorIndex * 20 + i + 1).padStart(3, '0'), sector: id,
        a, b: [a[0], a[1] + rowLength],
        control: id === 'C' && i >= 20 - controls,
      };
    });
    return { id, name, inverter: 'INV-' + String(sectorIndex + 1).padStart(2, '0'), x, y, width: 98, depth: 132, rows };
  });
  const affected = sites[2];
  const treatment = affected.rows.filter(row => !row.control);
  const referenceRows = affected.rows.filter(row => row.control);
  const bounds = [0, 0, 374, 327];
  const homes = [[329, 219], [344, 219]];
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const lerp = (a, b, n) => a + (b - a) * n;
  const active = (t, a, b) => t >= a && t < b;

  function environment(minute) {
    const clock = minute % 1440;
    const sun = active(clock, 358, 1187) ? Math.sin(Math.PI * (clock - 358) / 829) : 0;
    const cloud = active(minute, 953, 966);
    const front = cloud ? .46 * Math.sin(Math.PI * (minute - 953) / 13) : 0;
    const poa = (sun ** 1.22) * 1030 * (1 - front);
    const air = 17 + 10 * sun;
    const module = air + poa * .024;
    const gust = active(minute, 1209, 1222)
      ? 8.2 + .75 * Math.sin((minute - 1209) / 13 * Math.PI)
      : 4.6 + .55 * Math.sin(minute / 12);
    const limit = active(minute, 1000, 1020) ? 1.65 : nominalAc;
    const missing = active(minute, 1012, 1027);
    return {
      poa, air, module, gust, cloud, limit, missing,
      forecastGust: active(minute, 1209, 1225) ? 8.9 : 5.3,
      rain: 0,
    };
  }

  function pathFor(rows, home, kind) {
    const segments = [];
    let point = home, end = 0, energy = 0;
    function add(to, seconds, phase, kw, row = null, completesRow = false) {
      if (!seconds) return;
      segments.push({ from: point, to, start: end, end: end + seconds, phase, kw, row, completesRow });
      energy += kw * seconds / 3600;
      point = to;
      end += seconds;
    }
    const drive = (to, phase = 'Trasferimento') => add(to, distance(point, to) / speedTransfer, phase, 1.4);
    const corridor = affected.y + affected.depth + 4;
    // Il robot si sposta a metà del corridoio fra due colonne (largo rowPitch − 2 fasce), a ovest della fila,
    // e gira a 1,5 m dalle teste: metà del varco di 3 m fra le due metà del settore.
    const aisle = row => row.a[0] - (rowPitch - 2 * stripWidth) / 2;
    const lane = 1.5;
    drive([home[0], corridor]);
    for (const row of rows) {
      // Si entra dalla testa sud (b), la più vicina al corridoio, e si percorre la fila verso nord.
      const start = [row.b[0] + .7, row.b[1]], finish = [row.a[0] + .7, row.a[1]];
      drive([aisle(row), point[1]]);
      drive([aisle(row), start[1] + lane]);
      drive([start[0], start[1] + lane]);
      drive(start);
      if (kind === 'clean') {
        add(start, 6.4, 'Preparazione', .35, row.id);
        add(finish, rowLength / speedClean, 'Pulizia', 2.4, row.id);
        add(finish, 3, 'Richiusura', .35, row.id);
        // Seconda passata sulla fascia accanto, stripWidth più a est, di ritorno verso la testa sud.
        const secondStrip = [finish[0] + stripWidth, finish[1]];
        const secondFinish = [start[0] + stripWidth, start[1]];
        drive([finish[0], finish[1] - lane]);
        drive([secondStrip[0], finish[1] - lane]);
        drive(secondStrip);
        add(secondStrip, 6.4, 'Preparazione', .35, row.id);
        add(secondFinish, rowLength / speedClean, 'Pulizia', 2.4, row.id, true);
        add(secondFinish, 3, 'Richiusura', .35, row.id);
        drive([point[0], point[1] + lane]);
      } else {
        add(start, 12, 'Preparazione', .35, row.id);
        add(finish, rowLength / speedClean, 'Ispezione', 1.1, row.id);
        drive([point[0], point[1] - lane]);
      }
    }
    const last = rows.at(-1);
    drive([aisle(last), point[1]], 'Rientro');
    drive([aisle(last), corridor], 'Rientro');
    drive([home[0], corridor], 'Rientro');
    drive(home, 'Rientro');
    return { kind, segments, end, energy, rows: rows.map(row => row.id) };
  }

  const soilingAt = (row, cleaned) => cleaned.has(row.id) ? cleanRatio : soilRatio;
  const average = readings => readings.reduce((sum, value) => sum + value, 0) / readings.length;

  function samplesAt(minute, weather, cleaned, repaired) {
    const reference = Math.min(nominalInverter, weather.poa / 1000 * (1 - .0035 * (weather.module - 25)) * .967);
    const band = sites.map(site => {
      const ratio = site.id === 'C' ? average(site.rows.map(row => soilingAt(row, cleaned))) : .99;
      const alarm = site.id === 'D' && minute >= 966 && !repaired;
      const beforeAlarm = reference * ratio;
      const physical = beforeAlarm * (alarm ? .47 : 1);
      return {
        id: site.id, inverter: site.inverter, alarm, expected: reference, ratio,
        raw: physical, beforeAlarm, quality: site.id === 'B' && weather.missing ? 'missing' : 'fresh',
      };
    });
    const beforeGrid = band.reduce((sum, signal) => sum + signal.raw, 0);
    const factor = beforeGrid > 0 ? Math.min(1, weather.limit / beforeGrid) : 1;
    const referenceMeters = [treatment, referenceRows].map(rows => {
      const expected = reference * rows.length / affected.rows.length;
      return { expected, ac: expected * average(rows.map(row => soilingAt(row, cleaned))) * factor };
    });
    const expected = reference * sites.length;
    const exported = beforeGrid * factor;
    const curtailedMw = beforeGrid * (1 - factor);
    const soil = Math.max(0, reference * cleanRatio - band.find(unit => unit.id === affected.id).beforeAlarm);
    const inverter = band.reduce((sum, unit) => sum + unit.beforeAlarm - unit.raw, 0);
    const residual = Math.max(0, expected - beforeGrid - soil - inverter);
    return {
      expected, exported, restricted: factor < 1, curtailedMw,
      losses: { soil, inverter, grid: curtailedMw, residual },
      comparison: { treated: referenceMeters[0], control: referenceMeters[1] },
      signals: band.map(signal => ({
        id: signal.id, inverter: signal.inverter, alarm: signal.alarm, quality: signal.quality,
        expected: signal.expected, ac: signal.quality === 'fresh' ? signal.raw * factor : null,
        normalized: reference > .01 && signal.quality === 'fresh' && factor === 1 ? signal.raw / reference : null,
      })),
    };
  }

  function createSimulation() {
    let minute = from - step;
    let repairReady = 0;
    let repairDone = false;
    let cleanEnd = null;
    let paused = false;
    let stableSince = null;
    let handover = false;
    let lowSamples = 0;
    let energy = 0;
    let previous = null;
    const counts = { observed: 0, gaps: 0 };
    const cases = {};
    const events = [];
    const reports = [];
    const history = [];
    const cleaned = new Set();
    const baseline = { treated: 0, control: 0 };
    const followup = { treated: 0, control: 0 };
    const evidence = { reported: 0, before: null, beforeMinutes: 0, after: null, verifiedMinutes: 0, recoveredKwh: 0, confirmed: false };
    const robot = homes.map((home, i) => ({
      id: 'RC-0' + (i + 1), home, battery: 92 - i * 5, used: 0, progress: 0, job: null, report: null,
    }));
    const inspectors = [
      pathFor(treatment.slice(0, 2), homes[0], 'inspect'),
      pathFor(referenceRows.slice(0, 2), homes[1], 'inspect'),
    ];
    const cleaners = [
      pathFor(treatment.slice(0, 8), homes[0], 'clean'),
      pathFor(treatment.slice(8), homes[1], 'clean'),
    ];
    const options = { clearHours: 4.3, missionCost: 18, tariff };

    function log(kind, title, detail, ticket = null, actor = 'Responsabile virtuale', missionId = null) {
      events.push(Object.freeze({ id: events.length + 1, minute, kind, title, detail, ticket, actor, missionId }));
    }

    function ticket(id, label, area, priority, owner, status, reason) {
      cases[id] = { id, label, area, priority, owner, status, reason, changed: minute };
      log(id === 'DATI-01' ? 'data' : 'decision', label, reason, id);
    }

    function mark(id, status, reason, kind = 'decision', actor) {
      if (cases[id].status === status) return;
      cases[id] = { ...cases[id], status, reason, changed: minute };
      log(kind, status, reason, id, actor);
    }

    function assign(paths, missionId) {
      robot.forEach((unit, i) => {
        unit.job = { ...paths[i], missionId, startUsed: unit.used };
        unit.progress = 0;
        unit.report = null;
      });
      log('robot', 'Missione trasmessa ai RoboClean',
        paths[0].kind === 'inspect' ? 'Ispezione dei filari e del gruppo di controllo.' : 'Pulizia a secco su 16 filari. Quattro filari di controllo protetti.',
        'RESA-01', 'Responsabile virtuale', missionId);
    }

    function move(unit) {
      if (!unit.job || unit.report) return;
      if (paused && unit.job.kind === 'clean') {
        const standbyKwh = .35 * step / 60;
        unit.used += standbyKwh;
        unit.battery -= standbyKwh / capacityKwh * 100;
        return;
      }
      const progress = Math.min(unit.job.end, unit.progress + step * 60);
      for (const segment of unit.job.segments) {
        const seconds = Math.min(progress, segment.end) - Math.max(unit.progress, segment.start);
        if (seconds <= 0) continue;
        const consumed = seconds * segment.kw / 3600;
        unit.used += consumed;
        unit.battery -= consumed / capacityKwh * 100;
        if (segment.completesRow && progress >= segment.end) cleaned.add(segment.row);
      }
      unit.progress = progress;
      if (progress < unit.job.end) return;
      const observations = unit.job.kind === 'inspect' ? unit.job.rows.map(id => {
        const row = affected.rows.find(item => item.id === id);
        return { id, control: row.control, ratio: soilingAt(row, cleaned) };
      }) : [];
      unit.report = Object.freeze({
        missionId: unit.job.missionId, unitId: unit.id, ticketId: 'RESA-01', minute, rows: unit.job.rows.length,
        rowIds: Object.freeze(unit.job.rows.slice()), kind: unit.job.kind, observations: Object.freeze(observations.map(Object.freeze)),
        missionKwh: unit.used - unit.job.startUsed, battery: unit.battery,
      });
      reports.push(unit.report);
      log('robot', unit.id + ' ha consegnato il rapporto',
        unit.job.kind === 'inspect' ? unit.report.rows + ' filari ispezionati nel settore C.'
          : unit.report.rows + ' filari completati a secco nel settore C.',
        'RESA-01', unit.id, unit.job.missionId);
    }

    function fleetAt(offset) {
      return robot.map(unit => {
        const suspended = unit.job?.kind === 'clean' && paused && !unit.report;
        const position = Math.min(unit.job?.end || 0, unit.progress + (suspended ? 0 : offset * 60));
        const segment = !unit.report && unit.job?.segments.find(s => s.end > position);
        const n = segment ? clamp((position - segment.start) / (segment.end - segment.start), 0, 1) : 0;
        return {
          id: unit.id, x: segment ? lerp(segment.from[0], segment.to[0], n) : unit.home[0],
          y: segment ? lerp(segment.from[1], segment.to[1], n) : unit.home[1],
          phase: suspended ? 'Sospeso per vento' : segment?.phase || 'In base',
          row: segment?.row || null, battery: unit.battery, used: unit.used,
          missionId: unit.job?.missionId || null, report: unit.report,
          mode: unit.job?.kind === 'clean' ? 'DRY' : 'Ispezione',
        };
      });
    }

    function simulate() {
      minute += step;
      const weather = environment(minute);
      const power = samplesAt(minute, weather, cleaned, repairDone);
      if (!previous) log('data', 'Turno aperto', 'Contatore, inverter, meteo e flotta sincronizzati.');
      if (weather.cloud && !previous?.weather.cloud) log('energy', 'Calo coerente con le nuvole', 'La resa attesa si aggiorna con l’irraggiamento. Monitoraggio in corso.');
      if (power.restricted && !previous?.power.restricted) log('energy', 'Limite di rete rilevato', 'Il setpoint del contatore spiega la riduzione dell’energia immessa.');
      if (!power.restricted && previous?.power.restricted) log('energy', 'Limite di rete rimosso', 'Il contatore segue di nuovo la disponibilità dei settori.');

      if (weather.missing) {
        if (!cases['DATI-01']) ticket('DATI-01', 'Misura inverter assente', 'B', 2, 'Monitoraggio', 'Verifica fonte',
          'INV-02 ha smesso di inviare dati. Il contatore del parco continua a misurare.');
      } else if (cases['DATI-01']?.status === 'Verifica fonte') {
        mark('DATI-01', 'Chiuso', 'Telemetria di INV-02 ripristinata.', 'data');
      }
      counts.observed++;
      if (weather.missing) counts.gaps++;

      if (power.signals[3].alarm && !cases['OM-01']) {
        ticket('OM-01', 'Derating termico inverter', 'D', 3, 'Tecnico O&M', 'Assegnato',
          'INV-04 segnala temperatura alta e potenza ridotta. Verifica sul quadro affidata a O&M.');
        repairReady = minute + 23;
      }
      if (repairReady && minute >= repairReady && !repairDone) {
        repairDone = true;
        mark('OM-01', 'Ripristinato', 'O&M conferma il ripristino della ventilazione. Controllo della resa in corso.', 'decision', 'Tecnico O&M');
      }
      if (cases['OM-01']?.status === 'Ripristinato' && power.signals[3].normalized >= .97 && minute >= repairReady + 3) {
        mark('OM-01', 'Chiuso', 'Resa di INV-04 tornata in linea con l’atteso.', 'energy');
      }

      const local = power.signals[2];
      const comparable = weather.poa >= 350 && local.normalized !== null;
      if (comparable && evidence.beforeMinutes < 30 && cleaned.size === 0) {
        const { treated, control } = power.comparison;
        baseline.treated += treated.ac / treated.expected * step;
        baseline.control += control.ac / control.expected * step;
        evidence.beforeMinutes += step;
        if (evidence.beforeMinutes === 30) {
          evidence.before = { treated: baseline.treated / 30, control: baseline.control / 30 };
          log('data', 'Baseline acquisita', 'Trenta minuti validi per confrontare trattati e controllo dopo la pulizia.', 'RESA-01');
        }
      }
      lowSamples = comparable && local.normalized < .94 && power.signals.filter(s => s.id !== 'C' && !s.alarm)
        .some(signal => signal.normalized >= .97) ? lowSamples + 1 : 0;
      if (lowSamples >= 8 && !cases['RESA-01']) {
        ticket('RESA-01', 'Perdita persistente di resa', 'C', 2, 'Responsabile virtuale', 'In verifica',
          'Settore C sotto l’atteso a irraggiamento comparabile. Richiesta ispezione sul campo.');
        assign(inspectors, 'IS-01');
      }

      const cleaning = robot.some(unit => unit.job?.kind === 'clean' && !unit.report);
      if (cleaning) {
        if (weather.gust >= stopWind && !paused) {
          paused = true;
          stableSince = null;
          mark('RESA-01', 'Sospeso per vento', 'Raffica oltre 7,5 m/s. Entrambi i RoboClean sospendono il lavoro.', 'weather');
        }
        if (paused) {
          if (weather.gust >= stopWind) stableSince = null;
          else if (stableSince === null) stableSince = minute;
          else if (minute - stableSince >= 3) {
            paused = false;
            mark('RESA-01', 'In esecuzione', 'Vento sotto soglia per tre minuti. Ripresa autorizzata sui filari in coda.', 'weather');
          }
        }
      }
      for (const unit of robot) move(unit);

      if (cases['RESA-01']?.status === 'In verifica' && robot.every(unit => unit.report?.missionId === 'IS-01')) {
        const observations = robot.flatMap(unit => unit.report.observations);
        evidence.reported = observations.length;
        const observed = average(observations.filter(sample => !sample.control).map(sample => sample.ratio));
        evidence.forecastKwh = (cleanRatio - observed)
          * treatment.length / affected.rows.length * options.clearHours * 1000;
        evidence.forecastNet = evidence.forecastKwh * tariff - options.missionCost;
        if (observed < .94 && evidence.forecastNet > 0) {
          mark('RESA-01', 'Pianificato', 'Riscontro di sporco nel settore C. Approvata pulizia DRY nella finestra serale con controllo protetto.');
        } else {
          mark('RESA-01', 'In osservazione', 'Le evidenze e il valore stimato richiedono ulteriore osservazione.');
        }
      }

      if (cases['RESA-01']?.status === 'Pianificato' && evidence.before && minute >= 1202 && weather.poa < 45 && weather.rain === 0
          && weather.gust < stopWind && weather.forecastGust < stopWind
          && robot.every((unit, i) => unit.battery - cleaners[i].energy / capacityKwh * 100 >= reserve)) {
        mark('RESA-01', 'In esecuzione', 'Finestra operativa aperta. Batteria e vento verificati.');
        assign(cleaners, 'CL-01');
      }

      if (cleanEnd === null && robot.every(unit => unit.report?.missionId === 'CL-01')) {
        cleanEnd = minute;
        mark('RESA-01', 'Da verificare', 'Ricevuti i rapporti CL-01. Attesa di irraggiamento utile per confrontare i filari trattati con il controllo.');
      }

      if (cleanEnd !== null && !evidence.confirmed && minute >= 1440 && comparable) {
        const { treated, control } = power.comparison;
        const treatedRatio = treated.ac / treated.expected;
        const controlRatio = control.ac / control.expected;
        followup.treated += treatedRatio * step;
        followup.control += controlRatio * step;
        const sampleGain = treatedRatio - evidence.before.treated - (controlRatio - evidence.before.control);
        evidence.recoveredKwh += sampleGain * treated.expected * 1000 * step / 60;
        evidence.verifiedMinutes += step;
        evidence.after = { treated: followup.treated / evidence.verifiedMinutes, control: followup.control / evidence.verifiedMinutes };
        if (evidence.verifiedMinutes >= 30) {
          evidence.gain = evidence.after.treated - evidence.before.treated - (evidence.after.control - evidence.before.control);
          evidence.confirmed = true;
          mark('RESA-01', 'Chiuso', 'Confronto completato su 30 minuti validi. Il settore trattato recupera resa rispetto ai filari di controllo.', 'outcome');
        }
      }

      if (!handover && minute >= 2036 && evidence.confirmed && Object.values(cases).every(item => item.status === 'Chiuso')) {
        handover = true;
        log('decision', 'Consegna del turno', 'Tre ticket chiusi, due RoboClean in base e verifica del rendimento archiviata.');
      }

      if (previous) energy += power.exported * step / 60;
      if (minute % 2 === 0) history.push({ minute, expected: power.expected, exported: power.exported });
      previous = { weather, power };
    }

    function advanceTo(target) {
      const until = clamp(target, from, to);
      if (until < minute) throw new Error('Il turno avanza in ordine cronologico');
      while (minute + step <= until) simulate();
      return {
        minute: until, ...previous, energy, cleaned, events, reports, history, cases: Object.values(cases),
        fleet: fleetAt(until - minute), evidence: { ...evidence }, options,
        productionFreshness: previous.weather.missing ? '4 / 5 inverter' : '5 / 5 inverter',
        lastSample: minute, counts: { ...counts },
      };
    }

    return { advanceTo };
  }

  const api = { scenario, createSimulation, minuteAt, turnSeconds, turnPosition, sites, homes, bounds, ratedMwp, nominalAc, rowAreaSqm, rowPitch, stripWidth, stopWind, reserve, step, speedClean, speedTransfer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SolarOakDemo = api;
})();

