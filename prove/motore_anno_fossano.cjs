const plant = require('../cabina-simulazione.js');

const quarter = 15 * 60000;
const sections = plant.sites.length;
const pairs = 8;
const robotReserve = 22;
const batteryUse = 2.3;
const empty = () => ({ expected: 0, export: 0, recovery: 0, baseline: 0, losses: [0, 0, 0, 0] });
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

function generation(poa, air, soil, untreated, verified, derating, cap) {
  const module = air + poa * .024;
  const reference = Math.round(Math.min(900000, poa * 1000 * (1 - .0035 * (module - 25)) * .967) / 4);
  const raw = soil.map(value => Math.round(reference * (1 - value)));
  const inverter = raw.map((value, i) => Math.round(value * derating[i]));
  const available = inverter.map(value => Math.round(value * .994));
  const beforeCap = sum(available);
  const exportWh = Math.min(beforeCap, cap);
  const alternative = state => Math.min(cap, sum(state.map((value, i) =>
    Math.round(Math.round(Math.round(reference * (1 - value)) * derating[i]) * .994))));
  const baseline = alternative(untreated);
  const expected = reference * sections;
  const ratio = beforeCap ? exportWh / beforeCap : 1;
  const confirmed = alternative(verified);
  return {
    expected, export: exportWh, baseline, recovery: Math.max(0, confirmed - baseline),
    verifying: Math.max(0, exportWh - confirmed),
    losses: [expected - sum(raw), sum(raw) - sum(inverter), beforeCap - exportWh, sum(inverter) - beforeCap],
    inverters: available.map(value => Math.round(value * ratio)),
  };
}

function buildYear(meteo, length = 365, { window, boardReports } = {}) {
  if (meteo.year !== 2023 || meteo.hours.length !== 8760 || meteo.precipitation.length !== 365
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
    const power = generation(poa, air, soil, untreated, verified, derating, cap);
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
  return { version: 'fossano-anno-2023-v1', year: meteo.year, start: meteo.start, end, quarter, days, months, jobs, faults, totals: annual,
    site: { id: 'demo-fossano-5mwp', name: 'Fossano (CN)', mwp: plant.ratedMwp, nominalAc: plant.nominalAc, rows: 100 },
    weather: { solar: meteo.radiationSource, rain: meteo.rainSource } };
}

module.exports = { buildYear, add, empty, workMinutes, adverseWeather, robotReserve, batteryUse };
