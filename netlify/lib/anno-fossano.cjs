const { position, playbackOf, quarterAt } = require('./tempo-fossano.js');
const tickets = require('./lavoro-fossano.cjs');
const { maintenanceView } = require('./manutenzione-fossano.cjs');
// L'anno vivo dura un mese (12x); il collaudo CL-06 si ripete a 60x.
const speed = 12;
const replaySpeed = 60;
const cl06 = { id: 'cl06', label: 'Collaudo CL-06', from: Date.parse('2023-01-31T22:45:00Z'), until: Date.parse('2023-02-01T09:00:00Z') };
cl06.period = (cl06.until - cl06.from) / replaySpeed + 120000;
const wind = { id: 'cl06-vento', label: 'CL-06 con raffica', from: cl06.from,
  until: Date.parse('2023-02-01T01:00:00Z'), period: 600000 };
const statusCode = { 'In esecuzione': 'In corso', 'Da verificare': 'Completata', Chiuso: 'Completata',
  'Sospeso per vento': 'Sospesa per vento', 'Sospeso per meteo': 'Sospesa per meteo', 'In ricarica': 'In ricarica',
  'Da riprogrammare': 'Da riprogrammare' };

function customerJob(job, replay) {
  return { mission: job.mission, order: job.order, at: job.at, complete: job.complete, verifiedAt: job.verifiedAt,
    gain: job.gain, outcome: job.outcome, treatedRows: job.treatedRows, sector: job.sector, stages: job.stages.map(stage => ({ at: stage.at, rows: stage.rows,
      status: statusCode[stage.status] || 'Pianificata' })),
    ...(job.board ? { board: { reports: job.board.reports.map(({ endedAt, rows }) => ({ endedAt, rows })) } } : {}),
    ...(replay && job.mission === 'CL-06' ? { verificationWh: job.verificationWh } : {}) };
}

const customerTotal = ({ export: exported, recovery }) => ({ export: exported, recovery });

function dayView(run, day, forCustomer, ticket, replay) {
  const yearlyJobs = run.jobs.filter(job => job.at < day.end);
  const previous = yearlyJobs.findLast(job => job.verifiedAt !== null && job.verifiedAt < day.start);
  const jobs = yearlyJobs.filter(job => job === previous || job.verifiedAt === null || job.verifiedAt >= day.start
    || job.mission === ticket || (!forCustomer && job.id === ticket));
  const faults = run.faults.filter(fault => fault.at < day.end && (fault.end >= day.start || fault.id === ticket));
  const months = run.months.filter((month, i) => i + 1 < run.months.length && run.months[i + 1].start <= day.start);
  const view = forCustomer ? {
    date: day.date, start: day.start, end: day.end,
    opening: customerTotal(day.opening), monthOpening: customerTotal(day.monthOpening),
    samples: day.samples.map(row => ({ ...customerTotal(row), job: row.job, pairs: row.pairs })),
  } : day;
  return {
    day: view,
    completedBeforeDay: yearlyJobs.filter(job => job.complete !== null && job.complete < day.start).length,
    jobs: forCustomer ? jobs.map(job => customerJob(job, replay)) : jobs,
    months: forCustomer ? months.map(({ month, totals }) => ({ month, totals: customerTotal(totals) })) : months,
    ...(forCustomer ? {} : { faults, weather: run.weather }),
  };
}

// Giorno e istante richiesti: l'ora viva (`live`), oppure un giorno d'archivio a un'ora precisa o a fine giornata.
function moment(run, url, live, replay) {
  const requested = replay ? null : url.searchParams.get('giorno');
  const found = run.days.findIndex(day => live < day.end);
  const active = found < 0 ? run.days.length - 1 : found;
  const day = requested === null ? run.days[active] : run.days.find(entry => entry.date === requested);
  // ora=HH:MM vale solo con giorno; fuori formato si ignora
  const hour = requested !== null && /^([01]\d|2[0-3]):[0-5]\d$/.test(url.searchParams.get('ora') || '') ? url.searchParams.get('ora') : null;
  // day.end è già il giorno dopo: a fine giornata, o a un'ora oltre l'ultimo quarto d'ora, vale l'ultimo istante del giorno
  const at = !day ? null : requested === null ? live : Math.min(hour ? quarterAt(day, run.quarter, hour) : day.end, day.end - 1);
  return { requested, active, day, hour, at };
}

function calendar(run, epoch, url, role, now = Date.now(), replay) {
  const forCustomer = role === 'customer';
  const ticket = replay ? (forCustomer ? 'CL-06' : 'RESA-06') : url.searchParams.get('ticket');
  const timing = { version: run.version, origin: 'simulazione', year: run.year, now, epoch, speed: replay ? replaySpeed : speed,
    start: run.start, end: run.end, quarter: run.quarter, ...(replay ? { replay } : {}) };
  const live = position(timing, now);
  const { requested, active, day, hour, at } = moment(run, url, live, replay);
  if (!day) return null;
  const next = requested === null ? run.days[active + 1] : null;
  const previous = replay ? run.days[active - 1] : null;
  return {
    calendar: { ...timing, current: run.days[active].date, first: run.days[0].date, last: run.days.at(-1).date, count: run.days.length, closed: live >= run.end,
      ...(hour ? { at: quarterAt(day, run.quarter, hour) } : {}) },
    site: run.site, ...dayView(run, day, forCustomer, ticket, replay), next: next ? dayView(run, next, forCustomer, ticket, replay) : null,
    ...(previous ? { previous: dayView(run, previous, forCustomer, ticket, replay) } : {}),
    // decisione R2: la vista interna della Manutenzione per tutti i ruoli tranne il cliente
    ...(forCustomer ? {} : { maintenance: maintenanceView(run, at, { customer: false }) }),
  };
}

// Vista della Manutenzione allo stesso istante che userebbe calendar(); il cliente la riceve senza misure.
function manutenzione(run, epoch, url, role, now = Date.now()) {
  const { day, at } = moment(run, url, position({ start: run.start, end: run.end, epoch, speed }, now));
  return day ? maintenanceView(run, at, { customer: role === 'customer' }) : null;
}

async function collaudo(run, url, role, project, authorization) {
  const replay = playbackOf(url.searchParams) === 'cl06-vento' ? wind : cl06;
  const result = await tickets.collaudo(project, authorization, replay.id);
  if (result.status !== 200) return { status: result.status,
    error: result.status === 503 ? 'Orologio del collaudo temporaneamente non disponibile.' : result.error };
  const anchor = result.body.anchor;
  if (!Number.isSafeInteger(anchor) || anchor <= 0) return { status: 503, error: 'Orologio del collaudo non disponibile.' };
  return { status: 200, body: calendar(run, anchor, url, role, Date.now(), { ...replay, anchor }) };
}

function period(run, filters, { diagnostics = true } = {}) {
  const day = filters.get('giorno'), month = filters.get('mese');
  const from = filters.get('dal'), through = filters.get('al');
  let selected;
  if (month && !day && !from && !through && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    selected = run.days.filter(row => row.date.slice(0, 7) === month);
  } else if (day && !month && !from && !through) {
    selected = run.days.filter(row => row.date === day);
  } else if (from && through && !day && !month) {
    const start = run.days.findIndex(row => row.date === from);
    const end = run.days.findIndex(row => row.date === through);
    if (start >= 0 && end >= start) selected = run.days.slice(start, end + 1);
  }
  if (!selected?.length) return null;
  const days = selected.map(row => ({
    date: row.date,
    energyWh: row.totals.export,
    recoveryWh: row.totals.recovery,
    completed: run.jobs.filter(job => job.complete !== null && job.complete >= row.start && job.complete < row.end).length,
    ...(diagnostics ? { missing: row.samples.filter(sample => sample.missing >= 0).length } : {}),
  }));
  const totals = Object.fromEntries(Object.keys(days[0]).filter(key => key !== 'date')
    .map(key => [key, days.reduce((sum, day) => sum + day[key], 0)]));
  return { site: run.site, origin: 'simulazione', from: days[0].date, through: days.at(-1).date, days, totals };
}

module.exports = { calendar, manutenzione, collaudo, playbackOf, period, speed, replaySpeed, cl06, wind };
