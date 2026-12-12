const { sites, stopWind } = require('../cabina-simulazione.js');
const { speed } = require('../netlify/lib/anno-fossano.cjs');
const { workMinutes, adverseWeather, robotReserve, batteryUse } = require('./motore_anno_fossano.cjs');

const timeInRome = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function interventionSlots(year, epoch) {
  const { quarter } = year;
  const samples = year.days.flatMap(day => day.samples);
  const allowedAtNight = samples.map((_, index) => {
    const [hour, minute] = timeInRome.format(year.start + index * quarter).split(':').map(Number);
    return workMinutes(hour * 60 + minute);
  });
  const wallTime = at => epoch + (at - year.start) / speed;
  const windows = [];
  for (const job of year.jobs) {
    const start = (job.at - year.start) / quarter + 1;
    const horizon = Math.min(start + 7 * 96, samples.length);
    const length = job.treatedRows / 2;
    const firstWork = job.stages.find(stage => stage.status === 'In esecuzione')?.at ?? year.end;
    let count = 0;
    for (let index = start; index + length <= horizon && count < 3; index++) {
      if (!allowedAtNight[index] || Math.min(...samples[index].battery) < robotReserve + (length - 1) * batteryUse) continue;
      const window = samples.slice(index, index + length);
      const gust = Math.max(...window.map(sample => sample.gust));
      const unavailable = window.some((sample, offset) => !allowedAtNight[index + offset]
        || adverseWeather(sample.rain, sample.air) || (sample.working && sample.job !== job.order));
      if (gust >= stopWind || unavailable) continue;

      const opens = year.start + index * quarter;
      const closes = opens + length * quarter;
      const acceptUntil = wallTime(Math.min(opens, firstWork));
      if (acceptUntil <= wallTime(job.at)) continue;
      windows.push({ ticket: job.id, sector: sites[job.sector].id, rows: job.treatedRows, opens, closes, acceptUntil, gust });
      count++;
      index += length - 1;
    }
  }
  return windows;
}

function interventionSlotsSql(year, epoch) {
  const values = interventionSlots(year, epoch).map(row =>
    "  ('" + row.ticket + "', '" + row.sector + "', " + [row.rows, row.opens, row.closes, row.acceptUntil, row.gust].join(', ') + ')');
  return "insert into solar_oak_pilot.intervention_slot (site_id, edition, ticket_id, sector, rows, starts_at, ends_at, accept_until, gust)\n"
    + "select '" + year.site.id + "', '" + year.version + "', ticket, sector, rows, to_timestamp(opens / 1000.0), to_timestamp(closes / 1000.0),\n"
    + '  to_timestamp(cutoff / 1000.0), gust from (values\n' + values.join(',\n')
    + '\n) as source(ticket, sector, rows, opens, closes, cutoff, gust);\n';
}

// La decisione e' registrata in tempo reale: va convertita con la velocita' a cui l'anno girava allora.
function approvedWindow(decision, yearStart, epoch, speed) {
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('approvedWindow: velocita\' di registrazione della decisione mancante');
  const opens = Date.parse(decision.startsAt);
  const closes = Date.parse(decision.endsAt);
  const approvedAt = yearStart + (Date.parse(decision.at) - epoch) * speed;
  if (!['approve', 'reschedule'].includes(decision.kind)
    || !/^RESA-\d{2,3}$/.test(decision.ticket)
    || decision.mission !== decision.ticket.replace('RESA-', 'CL-')
    || ![opens, closes, approvedAt].every(Number.isSafeInteger)
    || approvedAt < yearStart || opens < approvedAt || closes <= opens) {
    throw new Error('Decisione di pianificazione incompatibile con il calendario del collaudo');
  }
  return { ticket: decision.ticket, sector: decision.sector, rows: decision.rows, approvedAt, opens, closes };
}

module.exports = { interventionSlots, interventionSlotsSql, approvedWindow };
