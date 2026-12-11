const { createHash } = require('node:crypto');
const fs = require('node:fs');
const meteo = require('../fossano-meteo-2023.json');
const { buildYear } = require('./motore_anno_fossano.cjs');
const { approvedWindow, interventionSlots } = require('./finestre_fossano.cjs');
const { speed } = require('../netlify/lib/anno-fossano.cjs');
const { epochUtc } = require('../fossano-lancio.json');

const digest = value => createHash('sha256').update(value).digest('hex');
const iso = at => new Date(at).toISOString();

function buildComparison() {
  const length = 35;
  const epoch = Date.parse(epochUtc);
  const base = buildYear(meteo, length);
  const job = base.jobs.find(item => item.mission === 'CL-06');
  const windows = interventionSlots(base, epoch).filter(slot => slot.ticket === job.id).slice(0, 2);
  if (windows.length !== 2) throw new Error('Servono due finestre valide per CL-06.');
  const from = windows[0].opens;
  const until = Date.parse('2023-02-04T00:00:00+01:00');
  const decisions = ['Prima finestra', 'Rinvio'];
  const variants = windows.map((slot, i) => {
    const receipt = { ticket: job.id, mission: job.mission, sector: slot.sector, rows: slot.rows,
      kind: i === 0 ? 'approve' : 'reschedule', startsAt: iso(slot.opens), endsAt: iso(slot.closes),
      at: iso(epoch + (job.at - base.start) / speed) };
    const window = approvedWindow(receipt, base.start, epoch, speed);
    const run = buildYear(meteo, length, { window });
    const mission = run.jobs.find(item => item.id === job.id);
    const evidence = mission.verificationSamples.filter(sample => sample.at + sample.minutes * 60000 <= until);
    const verified = mission.verifiedAt !== null && mission.verifiedAt <= until;
    const samples = run.days.flatMap(day => day.samples)
      .slice((from - run.start) / run.quarter, (until - run.start) / run.quarter);
    const duringMission = samples.filter(sample => sample.job === mission.order && sample.working);
    return {
      strategy: decisions[i], startsAt: slot.opens, endsAt: slot.closes, gust: slot.gust,
      exportedWh: samples.reduce((energy, sample) => energy + sample.export, 0),
      robotMinutes: duringMission.reduce((minutes, sample) => minutes + sample.battery.length * run.quarter / 60000, 0),
      rows: mission.stages.findLast(stage => stage.at <= until).rows,
      proof: { outcome: verified ? mission.outcome : 'in_attesa',
        recoveryWh: verified ? mission.verificationWh : null,
        minutes: evidence.reduce((total, sample) => total + sample.minutes, 0),
        samples: evidence, verifiedAt: verified ? mission.verifiedAt : null },
    };
  });
  const result = { origin: 'simulazione', site: base.site.id, ticket: job.id, mission: job.mission,
    sector: windows[0].sector, plannedRows: job.treatedRows, controlRows: job.controlRows,
    from, until, intervalMinutes: base.quarter / 60000, engineVersion: base.version,
    weather: { year: meteo.year, radiation: meteo.radiationSource, rain: meteo.rainSource,
      fingerprint: digest(JSON.stringify(meteo)) },
    engine: digest(['./motore_anno_fossano.cjs', './finestre_fossano.cjs', '../cabina-simulazione.js']
      .map(file => fs.readFileSync(require.resolve(file), 'utf8').replaceAll('\r\n', '\n')).join('\0')),
    variants };
  return { ...result, version: digest(JSON.stringify(result)) };
}

function seedSql(model) {
  return "insert into solar_oak_pilot.decision_lab_model (site_id, version, dataset)\n"
    + "values ('" + model.site + "', '" + model.version + "', '" + JSON.stringify(model).replaceAll("'", "''") + "'::jsonb);\n";
}

if (require.main === module) {
  const model = buildComparison();
  process.stdout.write(process.argv.includes('--sql') ? seedSql(model) : JSON.stringify(model) + '\n');
}

module.exports = { buildComparison, seedSql };
