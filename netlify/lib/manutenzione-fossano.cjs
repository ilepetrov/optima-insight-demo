const { sunAt, trackerAngle, TRACKER } = require('./fossano-tracker.js');
const { quarterAt } = require('./tempo-fossano.js');

const month = 30 * 86400000;
// soglia dell'erba fissata dal progetto, la stessa che il motore scrive nei ticket SFA
const grassThreshold = 25;
const iso = ms => new Date(ms).toISOString();
// un istante dopo `at` non è ancora successo: vale null, non la data futura
const past = (ms, at) => ms !== null && ms <= at ? iso(ms) : null;

// Angolo atteso dal sole; sotto l'elevazione minima non c'è: null, mai la posizione notturna 0°.
function expectedAt(at) {
  const sun = sunAt(at);
  return sun.elevation < TRACKER.minElevation ? null : trackerAngle(sun.elevation, sun.azimuth, TRACKER);
}

// Lettura di una fila in un quarto d'ora: senza sole sopra la soglia non c'è misura; nel settore senza dati la
// misura manca. Riferimento: l'angolo comandato. Decisione R21: in protezione dalla grandine la piattaforma ha
// comandato TRACKER.stow, e una fila a 60° è in regola; fuori dalla protezione è l'angolo d'inseguimento.
// Misura = angolo fermo se la fila è bloccata, altrimenti il riferimento. `tracking` si passa già calcolato.
function reading(run, row, at, sample, tracking = expectedAt(at)) {
  if (tracking === null) return { expected: null, value: null };
  const { stuck, hail } = run.maintenance;
  const expected = hail.some(event => at >= event.stowFrom && at < event.stowTo) ? TRACKER.stow : tracking;
  if (sample.missing === row.sector) return { expected, value: null };
  const still = stuck.find(event => event.row === row.id && at >= event.from && at < event.to);
  return { expected, value: still ? still.angle : expected };
}

// Verifiche del giorno fino ad `at`: si contano le letture dei quarti d'ora iniziati entro `at`;
// l'erba si misura alle 08:00 di Roma, tutte le zone insieme.
function coverage(run, day, at) {
  const { rows, grass } = run.maintenance;
  const verified = new Set(), outside = new Set();
  day.samples.forEach((sample, i) => {
    const start = day.start + i * run.quarter;
    const tracking = start > at ? null : expectedAt(start);
    if (tracking === null) return;
    for (const row of rows) {
      const { expected, value } = reading(run, row, start, sample, tracking);
      if (value === null) continue;
      verified.add(row.id);
      if (Math.abs(value - expected) > TRACKER.tolerance) outside.add(row.id);
    }
  });
  const morning = grass.mornings.find(item => item.date === day.date);
  const heights = morning && quarterAt(day, run.quarter, '08:00') <= at ? morning.heights : [];
  return {
    inclinazione: { previsti: rows.length, verificati: verified.size, fuori_soglia: outside.size },
    vegetazione: { previsti: grass.zones.length, verificati: heights.length,
      fuori_soglia: heights.filter(height => height > grassThreshold).length },
  };
}

// Nomi dei campi come li legge manutenzione.js; il cliente non riceve la rilevazione.
function ticketView(ticket, at, customer) {
  const view = { id: ticket.id, tipo: ticket.kind, punto: ticket.point, zona: ticket.zone,
    aperto_il: iso(ticket.at), chiuso_il: past(ticket.closedAt, at) };
  if (customer) return view;
  const { reason, at: read, value, reference, threshold, evidence, image } = ticket.reading;
  return { ...view, rilevazione: { motivo: reason, rilevata_il: iso(read), valore: value, riferimento: reference,
    soglia: threshold, evidenza: evidence, immagine: image === null ? null : './icone/' + image } };
}

// Vista della Manutenzione all'istante `at` (ms) dell'anno simulato. Il giorno è quello che contiene `at`;
// a run.end vale l'ultimo. I ticket chiusi restano 30 giorni simulati, come dice la pagina.
function maintenanceView(run, at, { customer }) {
  const index = run.days.findIndex(day => at < day.end);
  const current = index < 0 ? run.days.length - 1 : index;
  const day = run.days[current];
  const { stuck, hail, tickets } = run.maintenance;
  const recent = end => end === null || end > at || at - end <= month;
  return {
    origin: 'simulazione', configurato: true, fuso: 'Europe/Rome',
    oggi: { giorno: day.date, ...coverage(run, day, at) },
    ieri: current > 0 ? coverage(run, run.days[current - 1], run.days[current - 1].end) : null,
    ticket: tickets.filter(ticket => ticket.at <= at && recent(ticket.closedAt)).map(ticket => ticketView(ticket, at, customer)),
    grandine: hail.filter(event => event.warnedAt <= at && recent(event.stowTo)).map(event => ({ id: event.id,
      avviso_il: iso(event.warnedAt), protezione_dal: past(event.stowFrom, at), protezione_al: past(event.stowTo, at),
      grandine_dal: past(event.hailFrom, at), grandine_al: past(event.hailTo, at) })),
    ...(customer ? {} : { file_ferme: stuck.filter(event => event.from <= at && at < event.to).map(event => event.row) }),
  };
}

module.exports = { maintenanceView, reading };
