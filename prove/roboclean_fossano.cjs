const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { sites, homes, bounds, speedClean, rowAreaSqm, rowPitch } = require('../cabina-simulazione.js');
const { approvedWindow, interventionSlots } = require('./finestre_fossano.cjs');
const { speed } = require('../netlify/lib/anno-fossano.cjs');

const script = path.join(__dirname, '../../06_sw_test/banco/fossano_cl06.py');
const robots = ['RC-01', 'RC-02'];
const siteId = 'demo-fossano-5mwp';
const iso = at => new Date(at).toISOString();

function scenario(year, epoch) {
  const job = year.jobs.find(job => job.mission === 'CL-06');
  const slot = interventionSlots(year, epoch).find(slot => slot.ticket === job.id);
  const decision = {
    ticket: job.id, mission: job.mission, kind: 'approve', sector: slot.sector, rows: slot.rows,
    startsAt: iso(slot.opens), endsAt: iso(slot.closes),
    at: iso(epoch + (job.at + year.quarter - year.start) / speed),
  };
  return { decision, window: approvedWindow(decision, year.start, epoch, speed) };
}

// ponytail: il bordo vede le file lungo x; scambio degli assi solo al banco
const swap = ([x, y]) => [y, x];

function inputForBoard(year, window) {
  const sector = sites.find(site => site.id === window.sector);
  const rows = sector.rows.filter(row => !row.control).slice(0, window.rows);
  const [x0, y0, x1, y1] = bounds;
  // Le file sono a coppie testa a testa sulla stessa colonna (2c a nord, 2c + 1 a sud) e il bordo vuole
  // una fila per corsia: valida_mappa chiede un passo costante fra le y0, e due file della stessa colonna
  // hanno la stessa. Ogni RoboClean prende quindi una metà del settore, RC-01 le file nord e RC-02 le sud,
  // e la sua mappa ha solo quelle.
  const half = (list, index) => list.filter((_, n) => n % 2 === index);
  const toBoard = row => {
    const [[ax, ay], [bx, by]] = [swap(row.a), swap(row.b)];
    const lunghezza_m = Math.hypot(bx - ax, by - ay);
    return { id: row.id, x0: ax, y0: ay, x1: bx, y1: by,
      lunghezza_m, corda_m: rowAreaSqm / lunghezza_m, h_tubo_m: 1.4 };
  };
  const maps = homes.map(swap).map(([x, y], index) => ({
    schema: 'roboclean.mappa_sito/1.0', site_id: siteId, filari: half(sector.rows, index).map(toBoard),
    corridoi: { pitch_m: rowPitch },
    geofence: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(swap),
    servizi: { ricarica: { x, y } },
  }));
  const missions = robots.map((robot, index) => ({
    schema: 'roboclean.missione/1.0', id: window.ticket.replace('RESA-', 'CL-') + '-' + robot,
    site_id: siteId, robot, modalita: 'dry', v_lavoro_ms: speedClean, status: 'planned',
    filari: half(rows, index).map(row => row.id),
    finestra: { max_h: (window.closes - window.opens) / 3600000 },
    window_start: iso(window.opens), window_end: iso(window.closes),
    regole_meteo: { stop_pulizia_ms: 7.5, stow_ms: 15, survival_ms: 24, isteresi: true },
    budget: { energia_kwh_max: 28, acqua_L_max: 0 },
  }));
  const start = (window.opens - year.start) / year.quarter;
  const count = (window.closes - window.opens) / year.quarter;
  const wind = year.days.flatMap(day => day.samples).slice(start, start + count)
    .map((sample, index) => [index * year.quarter / 1000, sample.gust]);
  return { opens: window.opens, maps, missions, wind };
}

function boardEvidence(input, received) {
  if (!Array.isArray(received) || received.length !== input.missions.length) {
    throw new Error('Mancano rapporti RoboClean attesi');
  }
  return received.map(({ report, trace, samples, retry, outbox }, index) => {
    const order = input.missions[index];
    const startedAt = Date.parse(report.started_at), endedAt = Date.parse(report.ended_at);
    if (report.site_id !== siteId || report.robot_id !== order.robot || report.mission_id !== order.id
      || report.report_id !== 'R-' + order.id || report.mode !== order.modalita || startedAt !== input.opens
      || !(endedAt > startedAt) || !samples || outbox !== 0 || !Array.isArray(trace) || !trace.length) {
      throw new Error('Rapporto di bordo incoerente con la missione ' + order.id);
    }
    const byRow = new Map(order.filari.map(id => [id, []]));
    for (const pass of report.passes) {
      const row = byRow.get(pass.filare_id);
      const from = Date.parse(pass.started_at), at = Date.parse(pass.ended_at);
      if (!row || !(startedAt <= from && from <= at && at <= endedAt) || !Number.isFinite(pass.m2) || pass.m2 < 0) {
        throw new Error('Passata incompatibile con l’assegnazione ' + order.id);
      }
      row.push({ area: pass.m2, at, ok: pass.esito === 'ok' && pass.oltre_limite_n === 0 });
    }
    const completedRows = [];
    for (const [id, passes] of byRow) {
      const area = passes.reduce((total, pass) => total + pass.area, 0);
      const tolerance = passes.length * .05 + .000001;
      if (area > rowAreaSqm + tolerance) throw new Error('Superficie dichiarata oltre il filare ' + id);
      if (area >= rowAreaSqm - tolerance && passes.every(pass => pass.ok)) {
        completedRows.push({ id, at: Math.max(...passes.map(pass => pass.at)), area });
      }
    }
    const telemetry = trace.map(([ts, x, y, mode, row, battery]) =>
      ({ at: Date.parse(ts), x: y, y: x, mode, row: row?.split('#')[0] || null, battery }));
    if (!telemetry.every((sample, i) => sample.at >= startedAt && (!i || sample.at >= telemetry[i - 1].at))) {
      throw new Error('Orologio della telemetria incoerente con il rapporto');
    }
    const energy = report.energy_kwh;
    return {
      reportId: report.report_id, unitId: 'RoboClean 0' + (index + 1), startedAt, endedAt,
      outcome: report.esito, reason: report.nota, completedRows, telemetry,
      missionKwh: Number.isFinite(energy) ? energy : null, battery: telemetry.at(-1).battery,
      samples, retry, raw: report,
    };
  });
}

function runBoard(input) {
  const proc = spawnSync('python', ['-B', '-X', 'utf8', script], {
    input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 180000,
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) throw new Error(proc.stderr || 'Esecuzione del software RoboClean fallita');
  return boardEvidence(input, JSON.parse(proc.stdout));
}

if (require.main === module) {
  const fs = require('node:fs');
  const { buildYear } = require('./motore_anno_fossano.cjs');
  const days = 35;
  const epoch = Date.parse(require('../fossano-lancio.json').epochUtc);
  const year = buildYear(require('../fossano-meteo-2023.json'), days);
  const { decision, window } = scenario(year, epoch);
  if (process.argv.includes('--rapporti-collaudo')) {
    // I due rapporti di bordo del collaudo CL-06: la notte com'è, e la stessa con raffica di 18 m/s
    // da 900 s dopo l'avvio (i valori del collaudo di novembre). La decisione dipende dall'ora di messa
    // in linea: si rigenerano a ogni cambio di fossano-lancio.json. `speed` è la velocità con cui la
    // decisione è registrata (decisione R18).
    const from = 900;
    const gust = { start: window.opens + from * 1000, end: window.closes, ms: 18 };
    const input = inputForBoard(year, window);
    const windy = { ...input, wind: input.wind.map(([second, value]) => [second, second >= from ? gust.ms : value]) };
    const boards = { 'fossano-cl06-bordo.json': { speed, decision, reports: runBoard(input) },
      'fossano-cl06-vento-bordo.json': { speed, decision, reports: runBoard(windy), gust } };
    for (const [name, board] of Object.entries(boards)) {
      board.reports = board.reports.map(({ raw, retry, ...report }) => report);
      fs.writeFileSync(path.join(__dirname, name), JSON.stringify(board) + '\n');
    }
    console.log(JSON.stringify({ epoch: new Date(epoch).toISOString(), speed, at: decision.at, files: Object.keys(boards) }));
  } else {
    const { prepare } = require('./prepara_netlify_performance.cjs');
    const boardReports = runBoard(inputForBoard(year, window));
    const { release } = prepare({ days, epoch, decision, boardReports });
    const reportsFile = path.join(release, 'rapporti-bordo-cl06.json');
    fs.writeFileSync(reportsFile, JSON.stringify(boardReports.map(report => report.raw), null, 2) + '\n');
    console.log(JSON.stringify({ release, reportsFile, ticket: decision.ticket, mission: decision.mission,
      rows: boardReports.reduce((count, report) => count + report.completedRows.length, 0) }));
  }
}

module.exports = { scenario, inputForBoard, runBoard, boardEvidence };
