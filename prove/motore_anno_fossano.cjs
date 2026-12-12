const plant = require('../cabina-simulazione.js');
const { sunAt, trackerAngle, cosIncidence, TRACKER } = require('../netlify/lib/fossano-tracker.js');

const quarter = 15 * 60000;
const sections = plant.sites.length;
const pairs = 8;
const robotReserve = 22;
const batteryUse = 2.3;
// losses: sporco, inverter, limite di rete, residuo, inseguitori (fila ferma e protezione dalla grandine)
const empty = () => ({ expected: 0, export: 0, recovery: 0, baseline: 0, losses: [0, 0, 0, 0, 0] });
const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const add = (total, row) => ({
  expected: total.expected + row.expected, export: total.export + row.export,
  recovery: total.recovery + row.recovery, baseline: total.baseline + row.baseline,
  losses: total.losses.map((value, i) => value + row.losses[i]),
});
const dateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const round = number => Math.round(number * 10) / 10;
const workMinutes = minute => minute >= 22 * 60 + 30 || minute < 4 * 60 + 30;
const adverseWeather = (rain, air) => rain >= .5 || air <= 0;
// Ora di Roma «AAAA-MM-GG HH:MM» in ms, con il fuso Europe/Rome (CET o CEST): null se quell'ora non esiste.
const romeAt = label => [1, 2].map(hours => Date.parse(label.replace(' ', 'T') + ':00Z') - hours * 3600000)
  .find(at => dateTime.format(at) === label) ?? null;
// Angolo atteso, con il backtracking del database; sotto l'elevazione minima non c'è: null, mai 0.
const expectedAngle = sun => sun.elevation >= TRACKER.minElevation ? trackerAngle(sun.elevation, sun.azimuth, TRACKER) : null;

// Quota del poa che arriva su un piano fermo a `angle`. Il poa di PVGIS (trackingtype=1) è su un tracker che segue
// il sole senza backtracking: la diretta si riporta in normale con la rotazione ideale (asse orizzontale, senza limiti),
// si riproietta sul piano fermo; la diffusa resta uguale.
function stillPlane(sun, poa, beam, angle) {
  const e = sun.elevation * Math.PI / 180, az = (sun.azimuth - TRACKER.axisAzimuth) * Math.PI / 180;
  const ideal = cosIncidence(sun, Math.atan2(Math.cos(e) * Math.sin(az), Math.sin(e)) * 180 / Math.PI);
  if (poa <= 0 || ideal < .05) return 1; // notte o diretta non ricostruibile: nessuna correzione
  return (beam / ideal * cosIncidence(sun, angle) + poa - beam) / poa;
}

// Erba simulata, non misurata (dichiarato in weather.grass): sei zone, crescita ogni mattina alle 08:00 di Roma
// con la stagione e la pioggia NASA POWER dei 7 giorni prima, sfalcio la notte stessa sopra 25 cm.
const grassZones = [...plant.sites.map((site, sector) => ({ id: site.id, sector, zone: 'sotto_moduli', label: 'Settore ' + site.id + ' · sotto i pannelli' })),
  { id: 'PER', sector: null, zone: 'perimetro', label: 'Perimetro' }];
const grassGrowth = [1, .9, 1.1, .95, 1.05, 1.2];
const grassImage = (height, mown = false) => mown ? 'erba-tagliata.svg'
  : height < 15 ? 'erba-bassa.svg' : height <= 25 ? 'erba-media.svg' : 'erba-alta.svg';

function grassOf(days, precipitation) {
  const heights = grassZones.map(() => 8);
  const mornings = [], mowings = [], tickets = [];
  days.forEach((day, index) => {
    const at = romeAt(day.date + ' 08:00');
    // nei primi 7 giorni dell'anno la somma è parziale: è gennaio, la stagione vale 0 e la pioggia non pesa
    const rain = sum(precipitation.slice(Math.max(0, index - 7), index)) >= 5 ? 1 : .4;
    const season = Math.max(0, Math.sin(Math.PI * (index + 1 - 60) / 245));
    grassZones.forEach((_, zone) => { heights[zone] += season * rain * grassGrowth[zone]; });
    mornings.push({ date: day.date, heights: heights.map(round) });
    grassZones.forEach((zone, i) => {
      const height = round(heights[i]);
      if (height <= 25) return;
      const id = 'SFA-' + String(mowings.length + 1).padStart(3, '0');
      const closedAt = days[index + 1] ? romeAt(days[index + 1].date + ' 08:00') : null;
      mowings.push({ id, zone: zone.id, at, mownAt: romeAt(day.date + ' 23:00'), closedAt, height });
      tickets.push({ id, kind: 'sfalcio', point: zone.label, zone: zone.zone, sector: zone.sector, at, closedAt, mission: null,
        reading: { reason: 'altezza_vegetazione', at, value: height, reference: null, threshold: 25,
          evidence: 'SIM-CAM-' + zone.id + '-' + day.date, image: grassImage(height) } });
      heights[i] = 6; // sfalcio delle 23:00: fino alla mattina dopo non si misura
    });
  });
  return { grass: { zones: grassZones, mornings, mowings }, tickets };
}

// TRK-001 (evento inventato, dichiarato in weather.events): si apre al primo quarto d'ora con la lettura simulata
// (sole ≥ minElevation) fuori tolleranza, si chiude al primo quarto d'ora con lettura da `to` in poi, quando la fila
// insegue di nuovo e la lettura torna l'atteso (scostamento 0).
function stuckTicket(event, end) {
  let opened = null;
  for (let at = event.from; at < end; at += quarter) {
    const expected = expectedAngle(sunAt(at));
    if (expected === null) continue;
    if (at >= event.to) return opened && { ...opened, closedAt: at };
    if (!opened && Math.abs(event.angle - expected) > TRACKER.tolerance) {
      opened = { id: event.id, kind: 'inclinazione', point: 'Fila ' + event.row, zone: 'moduli', sector: event.sector, at, closedAt: null,
        mission: null, reading: { reason: 'scostamento_angolare', at, value: event.angle, reference: expected,
          threshold: TRACKER.tolerance, evidence: null, image: null } };
    }
  }
  return opened;
}

// `tracking`: quota del riferimento di ogni settore dopo fila ferma o protezione (1 = inseguimento regolare).
// Lo sporco si conta sul riferimento ideale, gli inseguitori prendono il resto: così la quinta voce non sporca la prima.
// Baseline e confirmed (recupero da pulizia) partono dal riferimento già corretto.
function generation(poa, air, soil, untreated, verified, derating, cap, tracking) {
  const module = air + poa * .024;
  const reference = Math.round(Math.min(900000, poa * 1000 * (1 - .0035 * (module - 25)) * .967) / 4);
  const corrected = tracking.map(share => Math.round(reference * share));
  const clean = soil.map(value => Math.round(reference * (1 - value)));
  const raw = soil.map((value, i) => Math.round(corrected[i] * (1 - value)));
  const inverter = raw.map((value, i) => Math.round(value * derating[i]));
  const available = inverter.map(value => Math.round(value * .994));
  const beforeCap = sum(available);
  const exportWh = Math.min(beforeCap, cap);
  const alternative = state => Math.min(cap, sum(state.map((value, i) =>
    Math.round(Math.round(Math.round(corrected[i] * (1 - value)) * derating[i]) * .994))));
  const baseline = alternative(untreated);
  const expected = reference * sections;
  const ratio = beforeCap ? exportWh / beforeCap : 1;
  const confirmed = alternative(verified);
  return {
    expected, export: exportWh, baseline, recovery: Math.max(0, confirmed - baseline),
    verifying: Math.max(0, exportWh - confirmed),
    losses: [expected - sum(clean), sum(raw) - sum(inverter), beforeCap - exportWh, sum(inverter) - beforeCap, sum(clean) - sum(raw)],
    inverters: available.map(value => Math.round(value * ratio)),
  };
}

// maintenanceEvents: false serve solo alle prove (l'anno senza fila ferma né grandine); il sito usa il default.
function buildYear(meteo, length = 365, { window, boardReports, maintenanceEvents = true } = {}) {
  if (meteo.year !== 2023 || meteo.hours.length !== 8760 || meteo.beam?.length !== 8760 || meteo.precipitation.length !== 365
    || !Number.isInteger(length) || length < 1 || length > 365) {
    throw new Error('Calendario o copertura meteo incompleti');
  }
  if (window && ((window.opens - meteo.start) % quarter !== 0 || (window.closes - meteo.start) % quarter !== 0)) {
    throw new Error('Finestra di pulizia fuori dai quarti d’ora del modello');
  }
  if (boardReports && (!window || boardReports.length !== 2
    || boardReports.some(report => report.startedAt !== window.opens))) {
    throw new Error('Rapporti RoboClean privi della finestra di riferimento');
  }
  const rows = plant.sites.flatMap((site, sector) => site.rows.map(row => ({ id: row.id, sector })));
  // Eventi inventati, dichiarati in weather.events (progetto § 7.3): una fila ferma e una grandinata con le file in protezione.
  const stuck = [], hail = [];
  if (maintenanceEvents) {
    const from = romeAt('2023-08-22 09:00'), sun = sunAt(from);
    stuck.push({ id: 'TRK-001', row: 'F031', sector: rows.find(row => row.id === 'F031').sector, from,
      to: romeAt('2023-08-24 11:00'), angle: round(trackerAngle(sun.elevation, sun.azimuth, TRACKER)) });
    // la grandine cade il giorno di agosto con più pioggia nei dati NASA POWER
    const dates = meteo.precipitation.map((_, i) => dateTime.format(meteo.start + i * 86400000 + 12 * 3600000).slice(0, 10));
    const wettest = dates.reduce((best, date, i) => date.slice(5, 7) === '08'
      && (best < 0 || meteo.precipitation[i] > meteo.precipitation[best]) ? i : best, -1);
    const at = time => romeAt(dates[wettest] + ' ' + time);
    hail.push({ id: 'GRA-001', warnedAt: at('15:30'), stowFrom: at('15:30'), stowTo: at('17:45'), hailFrom: at('16:00'), hailTo: at('17:30') });
  }
  function tracking(at, poa, beam) {
    const shares = Array(sections).fill(1);
    const storm = hail.some(event => at >= event.stowFrom && at < event.stowTo);
    const row = stuck.find(event => at >= event.from && at < event.to);
    if (storm) return shares.map(() => stillPlane(sunAt(at), poa, beam, TRACKER.stow));
    if (row) shares[row.sector] = 1 - (1 - stillPlane(sunAt(at), poa, beam, row.angle)) / plant.sites[row.sector].rows.length;
    return shares;
  }

  const initial = [.014, .018, .059, .017, .023];
  const soil = [...initial], untreated = [...initial], verified = [...initial];
  const battery = [91, 88];
  const days = [], months = [], jobs = [], faults = [];
  let currentDay, currentJob, currentFault, annual = empty(), monthly = empty();

  function stage(job, at, status, reason) {
    if (status === job.stages.at(-1)?.status) return;
    job.stages.push({ at, status, reason, rows: job.progress * 2 });
  }

  function groups(sector) {
    return {
      treated: 1 - Math.max(0, (soil[sector] - .2 * untreated[sector]) / .8),
      control: 1 - untreated[sector],
    };
  }

  function replayBoard(job, at) {
    if (at < window.opens) return;
    const { reports, rows, endedAt, completed } = job.board;
    if (at === window.opens) stage(job, at, 'In esecuzione', 'Ordine ricevuto dal software di bordo RoboClean.');
    while (rows[job.progress * 2]?.at <= at) {
      const treated = 1 - groups(job.sector).treated;
      soil[job.sector] -= Math.max(0, treated - .006) * .8 / (job.treatedRows - job.progress * 2);
      job.progress += .5;
    }
    reports.forEach((report, i) => {
      if (at >= report.endedAt + quarter) return;
      const batteryAt = report.telemetry.findLast(sample => sample.at <= at)?.battery;
      if (Number.isFinite(batteryAt)) battery[i] = batteryAt;
    });
    if (at < endedAt || job.complete !== null || job.stages.at(-1).status === 'Da riprogrammare') return;
    if (completed) {
      job.complete = endedAt;
      stage(job, endedAt, 'Da verificare', 'Due rapporti di bordo ricevuti. Attesa di 30 minuti validi sui filari di controllo.');
    } else {
      const reasons = [...new Set(reports.filter(report => report.outcome !== 'completata').map(report => report.reason).filter(Boolean))];
      stage(job, endedAt, 'Da riprogrammare', reasons.length
        ? reasons.join(' · ') : 'I rapporti di bordo confermano solo una parte dei filari assegnati.');
    }
  }

  function startDay(date, at) {
    if (currentDay) {
      currentDay.end = at;
      annual = add(annual, currentDay.totals);
      monthly = add(monthly, currentDay.totals);
    }
    const month = date.slice(0, 7);
    if (months.at(-1)?.month !== month) {
      if (months.length) months.at(-1).totals = monthly;
      monthly = empty();
      months.push({ month, start: at });
    }
    const precipitation = meteo.precipitation[days.length];
    const season = 1 + .5 * Math.cos((days.length - 188) * Math.PI * 2 / 365);
    const dirty = [.0016, .0019, .0025, .0021, .0018];
    for (const state of [soil, untreated, verified]) {
      for (let index = 0; index < sections; index++) state[index] = Math.min(.12, state[index] + dirty[index] * season);
    }
    currentDay = { date, start: at, opening: annual, monthOpening: monthly, totals: empty(), precipitation, samples: [] };
    days.push(currentDay);
  }

  for (let index = 0; index < meteo.hours.length * 4; index++) {
    const at = meteo.start + index * quarter;
    const label = dateTime.format(at);
    const date = label.slice(0, 10);
    const hour = Number(label.slice(11, 13));
    const minute = hour * 60 + Number(label.slice(14, 16));
    if (date !== currentDay?.date) {
      if (days.length === length) break;
      startDay(date, at);
    }
    const day = days.length - 1;
    const [poa, air, wind] = meteo.hours[Math.floor(index / 4)];
    const gust = round(wind * 1.65 + .35 + .25 * Math.sin(index * .37));
    const rainStart = day * 7 % 20;
    const rain = hour >= rainStart && hour < rainStart + 4 ? currentDay.precipitation / 4 : 0;
    if (minute === (rainStart + 4) * 60 && currentDay.precipitation >= 3) {
      const wash = Math.max(.23, 1 - currentDay.precipitation / 24);
      for (const state of [soil, untreated, verified]) {
        for (let sector = 0; sector < sections; sector++) state[sector] = Math.max(.002, state[sector] * wash);
      }
    }

    if (currentFault && at >= currentFault.end) currentFault = null;
    if (day % 43 === 18 && minute === 11 * 60 + 45) {
      const sector = Math.floor(day / 43) % sections;
      currentFault = { id: 'INV-' + String(faults.length + 1).padStart(3, '0'), sector, at, end: at + 31 * 3600000 };
      faults.push(currentFault);
    }
    if (!currentJob && minute === 16 * 60 + 30) {
      const sector = soil.indexOf(Math.max(...soil));
      if (soil[sector] >= .026) {
        const id = String(jobs.length + 1).padStart(2, '0');
        currentJob = { id: 'RESA-' + id, mission: 'CL-' + id, order: jobs.length, sector, at, progress: 0, stages: [], validMinutes: 0,
          treatedRows: pairs * 2, controlRows: plant.sites[sector].rows.filter(row => row.control).length,
          before: groups(sector), verificationSamples: [], verificationWh: 0, complete: null, verifiedAt: null };
        if (currentJob.id === window?.ticket && (window.approvedAt < at || window.sector !== plant.sites[sector].id
          || window.rows !== currentJob.treatedRows || window.closes - window.opens < pairs * quarter)) {
          throw new Error('La decisione non corrisponde al ticket di pulizia simulato');
        }
        if (boardReports && currentJob.id === window?.ticket) {
          const reports = boardReports.map(({ raw, retry, completedRows, ...report }) =>
            ({ ...report, rows: completedRows.length, rowIds: completedRows.map(row => row.id) }));
          const rows = boardReports.flatMap(report => report.completedRows).sort((a, b) => a.at - b.at);
          const planned = new Set(plant.sites[sector].rows.slice(0, window.rows).map(row => row.id));
          if (new Set(rows.map(row => row.id)).size !== rows.length || rows.some(row => !planned.has(row.id)
            || row.at < window.opens || row.at > window.closes)) {
            throw new Error('Filari del rapporto fuori dall’ordine RoboClean');
          }
          currentJob.board = { reports, rows, endedAt: Math.max(...reports.map(report => report.endedAt)),
            completed: rows.length === window.rows && reports.every(report => report.outcome === 'completata') };
        }
        stage(currentJob, at, 'Pianificato', 'Perdita da sporco sopra soglia. Pulizia di 16 filari nella prossima finestra utile.');
        jobs.push(currentJob);
      }
    }

    let working = false;
    const reservation = currentJob?.id === window?.ticket ? window : null;
    if (currentJob?.board) replayBoard(currentJob, at);
    else if (reservation && currentJob.complete === null && at >= reservation.closes) {
      stage(currentJob, at, 'Da riprogrammare', 'Finestra approvata terminata. I filari ancora da pulire richiedono una nuova pianificazione.');
    }
    if (currentJob && !currentJob.board && currentJob.progress < pairs && workMinutes(minute)
      && (!reservation || (at >= reservation.opens && at < reservation.closes))) {
      const delay = gust >= plant.stopWind ? ['Sospeso per vento', 'Raffica modellata sopra la soglia del simulatore.']
        : adverseWeather(rain, air) ? ['Sospeso per meteo', 'Pioggia o gelo nella finestra di lavoro.']
        : Math.min(...battery) < robotReserve ? ['In ricarica', 'Attesa di carica sufficiente a terminare i filari in sicurezza.'] : null;
      if (delay) stage(currentJob, at, ...delay);
      else {
        stage(currentJob, at, 'In esecuzione', 'Finestra utile. Due RoboClean in pulizia a secco.');
        working = true;
      }
    } else if (!currentJob?.board && currentJob?.stages.at(-1).status === 'In esecuzione') {
      stage(currentJob, at, 'Pianificato', 'Finestra di lavoro chiusa. I filari rimanenti passano alla notte successiva.');
    }
    const cap = day % 11 < 2 && minute >= 11 * 60 + 30 && minute < 14 * 60 && poa > 500 ? 520000 : 1125000;
    const derating = Array.from({ length: sections }, (_, i) => currentFault?.sector === i ? .55 : 1);
    const power = generation(poa, air, soil, untreated, verified, derating, cap, tracking(at, poa, meteo.beam[Math.floor(index / 4)]));
    const missing = day % 19 === 6 && minute >= 630 && minute < 690 ? (day % sections) : -1;
    currentDay.samples.push({ ...power, poa, air, gust, rain: round(rain), cap, alarm: currentFault?.sector ?? -1, missing,
      job: currentJob ? jobs.length - 1 : -1, pairs: currentJob?.progress ?? 0, working, battery: battery.map(round) });
    currentDay.totals = add(currentDay.totals, power);

    for (let unit = 0; unit < battery.length; unit++) battery[unit] = working ? battery[unit] - batteryUse : Math.min(100, battery[unit] + 1.8);
    if (working) {
      const job = currentJob;
      const treated = 1 - groups(job.sector).treated;
      soil[job.sector] -= Math.max(0, treated - .006) * .8 / (pairs - job.progress);
      job.progress++;
      if (job.progress === pairs) {
        job.complete = at + quarter;
        job.reportBattery = battery.map(round);
        stage(job, job.complete, 'Da verificare', '16 filari trattati e rapporti ricevuti. Attesa di 30 minuti validi sui filari di controllo.');
      }
    } else if (currentJob?.complete != null && poa >= 180 && currentJob.sector !== missing && currentJob.sector !== currentFault?.sector) {
      const job = currentJob;
      job.validMinutes += 15;
      job.verificationWh += power.verifying;
      job.verificationSamples.push({ at, minutes: quarter / 60000 });
      if (job.validMinutes >= 30) {
        job.after = groups(job.sector);
        job.gain = (job.after.treated - job.before.treated) - (job.after.control - job.before.control);
        job.verifiedAt = at + quarter;
        const confirmed = job.gain > .001;
        job.outcome = confirmed ? 'confermato' : 'sotto_soglia';
        if (confirmed) verified[job.sector] = soil[job.sector];
        stage(job, job.verifiedAt, 'Chiuso', confirmed ? 'Recupero confermato nel modello dal confronto con i 4 filari di controllo.'
          : 'Verifica conclusa. Contributo incrementale sotto soglia.');
        currentJob = null;
      }
    }
  }

  const end = currentDay.start + currentDay.samples.length * quarter;
  if (window && (window.closes > end || !jobs.some(job => job.id === window.ticket))) {
    throw new Error('Ticket o finestra fuori dal periodo simulato');
  }
  currentDay.end = end;
  annual = add(annual, currentDay.totals);
  months.at(-1).totals = add(monthly, currentDay.totals);
  const { grass, tickets } = grassOf(days, meteo.precipitation);
  const happened = stuck.filter(event => event.from < end);
  const maintenance = { tracker: TRACKER, stuck: happened, hail: hail.filter(event => event.warnedAt < end), grass,
    tickets: [...happened.map(event => stuckTicket(event, end)).filter(Boolean), ...tickets].sort((a, b) => a.at - b.at), rows };
  return { version: 'fossano-anno-2023-tracker-v1', year: meteo.year, start: meteo.start, end, quarter, days, months, jobs, faults, totals: annual,
    site: { id: 'demo-fossano-5mwp', name: 'Fossano (CN)', mwp: plant.ratedMwp, nominalAc: plant.nominalAc, rows: 100 },
    weather: { solar: meteo.radiationSource, rain: meteo.rainSource, grass: 'Crescita dell’erba simulata, non misurata',
      events: 'Fila ferma e grandine simulate: eventi inventati per la prova, non misurati' }, maintenance };
}

module.exports = { buildYear, add, empty, workMinutes, adverseWeather, robotReserve, batteryUse, grassImage };
