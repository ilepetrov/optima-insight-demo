const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const engine = require('../cabina-simulazione.js');
const project = require('../performance-config.js');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { approvedWindow, interventionSlotsSql } = require('./finestre_fossano.cjs');
const { speed: calendarSpeed } = require('../netlify/lib/anno-fossano.cjs');
const launch = require('../fossano-lancio.json');
const cl06Board = require('./fossano-cl06-bordo.json');
const cl06WindBoard = require('./fossano-cl06-vento-bordo.json');

const owner = path.join(__dirname, '..');
const work = path.join(owner, '..', '.tmp');
const publicAssets = [
  'cabina_di_regia.html', 'cabina-app.js', 'solaroak-tema.js', 'fossano-periodo.js', 'cabina-parco.js', 'cabina-parco-fonti.js',
  'cabina-parco.css', 'solaroak-ui.css', 'cabina-simulazione.js', 'cabina-ticket.js', 'cabina-piano.js', 'cabina-consegne.js', 'cabina-banco.js',
  'orologio-turno.js', 'recupero_accesso.html', 'cabina.webmanifest',
  'icone/solar-oak-ufficiale.png', 'icone/solar-oak-ufficiale.svg', 'icone/solar-oak-ui.svg',
  'icone/erba-bassa.svg', 'icone/erba-media.svg', 'icone/erba-alta.svg', 'icone/erba-tagliata.svg',
  'performance.html', 'performance.css', 'performance.js', 'performance-dati.js', 'performance-config.js',
  'portale-cliente.html', 'portale-cliente.css', 'portale-cliente.js',
  'utenti.html', 'utenti.css', 'utenti.js', 'attiva-accesso.html', 'attiva-accesso.js',
  'manutenzione.html', 'manutenzione.css', 'manutenzione.js',
  'fossano-anno.css', 'fossano-anno.js', 'fossano-verifica.js', 'fossano-quadri.js', 'cabina-fossano-anno.js',
  'ecosistema.html', 'ecosistema.css', 'ecosistema-moto.js', 'icone/ecosistema-marchio.png',
  'icone/ecosistema-instrument.woff2', 'icone/ecosistema-font-OFL.txt', 'icone/ecosistema-simulatore-societario.webp',
  'icone/ecosistema-3d-cabina.webp', 'icone/ecosistema-3d-performance.webp', 'icone/ecosistema-3d-portale.webp',
];

function buildDataset() {
  const simulation = engine.createSimulation();
  let state = simulation.advanceTo(0);
  const from = state.minute;
  const to = engine.minuteAt(engine.turnSeconds);
  const samples = [], statuses = [];
  let beforeAt = null, verifiedAt = null;
  for (let at = from; at <= to; at += engine.step) {
    state = simulation.advanceTo(at);
    const { power, weather, evidence } = state;
    const item = state.cases.find(ticket => ticket.id === 'RESA-01');
    if (item && item.status !== statuses.at(-1)?.status) {
      statuses.push({ at, status: item.status, reason: item.reason });
    }
    if (beforeAt === null && evidence.before) beforeAt = at;
    if (verifiedAt === null && evidence.confirmed) verifiedAt = at;
    samples.push({
      at, expected: power.expected, exported: power.exported, energy: state.energy, losses: power.losses,
      irradiance: weather.poa, missingInverters: power.signals.filter(source => source.quality === 'missing').length,
      beforeMinutes: evidence.beforeMinutes, afterMinutes: evidence.verifiedMinutes,
    });
  }
  const { before, after, gain, recoveredKwh } = state.evidence;
  const sector = engine.sites.find(site => site.id === 'C');
  return {
    scenario: engine.scenario, from, to, step: engine.step, turnSeconds: engine.turnSeconds,
    engineHash: createHash('sha256').update(fs.readFileSync(path.join(owner, 'cabina-simulazione.js')))
      .update(fs.readFileSync(path.join(owner, 'orologio-turno.js'))).digest('hex'),
    plant: { siteId: 'demo-fossano-5mwp', name: 'Fossano (CN)', mwp: engine.ratedMwp, nominalAc: engine.nominalAc,
      rows: engine.sites.reduce((sum, site) => sum + site.rows.length, 0), inverters: engine.sites.length },
    ticket: { id: 'RESA-01', mission: 'CL-01', sector: sector.id,
      treated: sector.rows.filter(row => !row.control).map(row => row.id),
      control: sector.rows.filter(row => row.control).map(row => row.id) },
    evidence: { beforeAt, verifiedAt, before, after, gain, recoveredKwh },
    statuses, samples,
    events: state.events.map(({ minute, title, detail, ticket, missionId }) => ({ minute, title, detail, ticket, missionId })),
    reports: state.reports.filter(report => report.ticketId === 'RESA-01').map(
      ({ minute, unitId, missionId, rows, kind }) => ({ minute, unitId, missionId, rows, kind })),
  };
}

function prepare({ days = 365, epoch = Date.parse(launch.epochUtc), decision, boardReports } = {}) {
  if (!Number.isSafeInteger(epoch) || epoch <= 0) throw new Error('Origine del calendario non valida');
  const window = decision ? approvedWindow(decision, meteo.start, epoch, calendarSpeed) : undefined;
  const year = buildYear(meteo, days, { window, boardReports });
  fs.mkdirSync(work, { recursive: true });
  const release = fs.mkdtempSync(path.join(work, decision ? 'gemello-fossano-' : 'performance-netlify-'));
  const publicDir = path.join(release, 'public');
  const functionDir = path.join(release, 'functions', 'performance-turno');
  const portalDir = path.join(release, 'functions', 'portale-cliente');
  const cabinaDir = path.join(release, 'functions', 'cabina-anno');
  fs.mkdirSync(functionDir, { recursive: true });
  fs.mkdirSync(portalDir, { recursive: true });
  fs.mkdirSync(cabinaDir, { recursive: true });
  for (const name of publicAssets) {
    const dest = path.join(publicDir, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(owner, name), dest);
  }
  const config = path.join(publicDir, 'performance-config.js');
  if (decision) {
    const isolated = fs.readFileSync(config, 'utf8').replaceAll(project.authUrl, 'https://auth.fossano.test')
      .replaceAll(project.publishableKey, 'fossano-collaudo');
    fs.writeFileSync(config, isolated);
  }
  fs.copyFileSync(path.join(owner, 'netlify', 'functions', 'performance-turno', 'index.mjs'), path.join(functionDir, 'index.mjs'));
  fs.copyFileSync(path.join(owner, 'netlify', 'functions', 'cabina-anno', 'index.mjs'), path.join(cabinaDir, 'index.mjs'));
  fs.copyFileSync(path.join(owner, 'netlify', 'lib', 'eccezioni-fossano.cjs'), path.join(cabinaDir, 'eccezioni-fossano.cjs'));
  for (const dir of [functionDir, portalDir, cabinaDir]) {
    fs.copyFileSync(config, path.join(dir, 'config.cjs'));
    fs.copyFileSync(path.join(owner, 'netlify', 'lib', 'profilo-interno.cjs'), path.join(dir, 'profilo-interno.cjs'));
    fs.copyFileSync(path.join(owner, 'netlify', 'lib', 'lavoro-fossano.cjs'), path.join(dir, 'lavoro-fossano.cjs'));
  }
  fs.copyFileSync(path.join(owner, 'netlify', 'functions', 'portale-cliente', 'index.mjs'), path.join(portalDir, 'index.mjs'));
  fs.copyFileSync(path.join(owner, 'performance-dati.js'), path.join(portalDir, 'performance-dati.cjs'));
  const dataset = buildDataset();
  const artifact = 'export default ' + JSON.stringify(dataset) + ';\n';
  fs.writeFileSync(path.join(functionDir, 'turno-generato.mjs'), artifact);
  fs.writeFileSync(path.join(portalDir, 'turno-generato.mjs'), artifact);
  const calendar = 'module.exports=' + JSON.stringify({ ...year, epoch }) + ';\n';
  const launchEpoch = Date.parse(launch.epochUtc);
  const playback = [cl06Board, cl06WindBoard].map(board => {
    const window = approvedWindow(board.decision, meteo.start, launchEpoch, board.speed);
    const timeline = buildYear(meteo, 32, { window, boardReports: board.reports });
    const days = timeline.days.slice(-2);
    const jobs = timeline.jobs.filter(job => job.mission === 'CL-06');
    // La decisione del rapporto di bordo è registrata un quarto d'ora dopo l'apertura del ticket, all'origine di
    // fossano-lancio.json (roboclean_fossano.cjs, scenario): con l'origine spostata, in avanti o indietro, si ferma qui.
    const recordedAt = new Date(launchEpoch + (jobs[0].at + timeline.quarter - timeline.start) / board.speed).toISOString();
    if (board.decision.at !== recordedAt) {
      throw new Error('Rapporti di bordo del collaudo registrati per un\'altra origine del calendario ('
        + board.decision.at + ', attesa ' + recordedAt + '): rigenerali con roboclean_fossano.cjs --rapporti-collaudo');
    }
    if (board.gust) {
      const { start, end, ms } = board.gust;
      const job = jobs[0];
      job.stages.push({ at: start, status: 'Sospeso per vento', reason: 'Raffica simulata di ' + ms + ' m/s. I RoboClean interrompono la pulizia.',
        rows: job.board.rows.filter(row => row.at <= start).length });
      job.stages.sort((a, b) => a.at - b.at);
      for (const day of days) day.samples.forEach((sample, index) => {
        const at = day.start + index * timeline.quarter;
        if (at >= start && at < end) sample.gust = ms;
      });
    }
    return 'module.exports=' + JSON.stringify({ ...timeline, days, jobs }) + ';\n';
  });
  const tempo = path.join(owner, 'netlify', 'lib', 'tempo-fossano.js');
  fs.copyFileSync(tempo, path.join(publicDir, 'tempo-fossano.js'));
  for (const dir of [functionDir, portalDir, cabinaDir]) {
    fs.writeFileSync(path.join(dir, 'anno-generato.cjs'), calendar);
    fs.writeFileSync(path.join(dir, 'cl06-generato.cjs'), playback[0]);
    fs.writeFileSync(path.join(dir, 'cl06-vento-generato.cjs'), playback[1]);
    fs.copyFileSync(path.join(owner, 'netlify', 'lib', 'anno-fossano.cjs'), path.join(dir, 'anno-fossano.cjs'));
    fs.copyFileSync(tempo, path.join(dir, 'tempo-fossano.js'));
    for (const name of ['manutenzione-fossano.cjs', 'fossano-tracker.js']) {
      fs.copyFileSync(path.join(owner, 'netlify', 'lib', name), path.join(dir, name));
    }
  }
  fs.writeFileSync(path.join(release, 'netlify.toml'), '[build]\n  publish = "public"\n  functions = "functions"\n\n[functions]\n  node_bundler = "esbuild"\n');
  fs.writeFileSync(path.join(publicDir, 'index.html'), `<!doctype html>
<html lang="it">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="Cabina di Regia Solar OAK in modalità simulazione.">
<meta http-equiv="refresh" content="0; url=./cabina_di_regia.html?modalita=simulazione">
<title>Solar OAK · Cabina di Regia</title>
<link rel="icon" href="./icone/solar-oak-ufficiale.png">
<p><a href="./cabina_di_regia.html?modalita=simulazione">Apri la Cabina di Regia Solar OAK</a></p>
</html>
`);
  const policy = "default-src 'self'; connect-src 'self' " + project.authUrl
    + "; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  // X-Frame-Options vale anche per Cabina e recupero password, che non hanno
  // una CSP: nessuna pagina del sito si può mostrare dentro un altro sito.
  fs.writeFileSync(path.join(publicDir, '_headers'), `/*
  X-Robots-Tag: noindex, nofollow
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
/performance
  Content-Security-Policy: ${policy}
/performance.html
  Content-Security-Policy: ${policy}
/portale-cliente
  Content-Security-Policy: ${policy}
/portale-cliente.html
  Content-Security-Policy: ${policy}
/utenti
  Content-Security-Policy: ${policy}
/utenti.html
  Content-Security-Policy: ${policy}
/attiva-accesso
  Content-Security-Policy: ${policy}
/attiva-accesso.html
  Content-Security-Policy: ${policy}
/manutenzione
  Content-Security-Policy: ${policy}
/manutenzione.html
  Content-Security-Policy: ${policy}
/ecosistema
  Content-Security-Policy: default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'
/ecosistema.html
  Content-Security-Policy: default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'
`);
  return { release, publicDir, functionDir, portalDir, scenario: dataset.scenario, engineHash: dataset.engineHash,
    samples: dataset.samples.length, verified: dataset.evidence.recoveredKwh, annual: { days: year.days.length, epoch, version: year.version } };
}

// Righe dell'edizione dell'anno (year.version). I ticket TRK e SFA non hanno missione: mission_id null.
function ticketCatalogSql(year, epoch) {
  const quote = value => value === null ? 'null' : "'" + value.replaceAll("'", "''") + "'";
  const entries = [...year.jobs, ...year.faults, ...year.maintenance.tickets].map(ticket => {
    const opensAt = new Date(epoch + (ticket.at - year.start) / calendarSpeed).toISOString();
    return '  (' + [year.site.id, year.version, ticket.id, ticket.mission || null, opensAt].map(quote).join(', ') + ')';
  });
  return 'insert into solar_oak_pilot.ticket_catalog (site_id, edition, ticket_id, mission_id, opens_at) values\n'
    + entries.join(',\n') + ';\n';
}

if (require.main === module) {
  if (process.argv.includes('--catalogo-ticket')) {
    process.stdout.write(ticketCatalogSql(buildYear(meteo, 365), Date.parse(launch.epochUtc)));
  } else if (process.argv.includes('--finestre-interventi')) {
    process.stdout.write(interventionSlotsSql(buildYear(meteo), Date.parse(launch.epochUtc)));
  } else {
    const days = process.env.FOSSANO_GIORNI ? Number(process.env.FOSSANO_GIORNI) : 365;
    const epoch = Date.parse(process.env.FOSSANO_ORIGINE_UTC || launch.epochUtc);
    console.log(JSON.stringify(prepare({ days, epoch })));
  }
}
module.exports = { buildDataset, prepare, ticketCatalogSql };
