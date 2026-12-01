const { position } = require('./tempo-fossano.js');

const sectors = 'ABCDE';
const pauses = new Set(['Sospeso per vento', 'Sospeso per meteo']);

function exceptions(view) {
  const { day, calendar } = view;
  const count = Math.min(day.samples.length - 1, Math.floor((position(calendar, calendar.now) - day.start) / calendar.quarter));
  const at = day.start + count * calendar.quarter;
  const sample = day.samples[count];
  const cases = [];
  for (const job of view.jobs) {
    const stage = job.stages.findLast(item => item.at <= at);
    if (stage?.status === 'Da riprogrammare') {
      cases.push({ id: job.id, kind: 'incompleto', sector: sectors[job.sector],
        detail: (stage.rows + ' / ' + job.treatedRows + ' filari confermati · ' + stage.reason).slice(0, 300),
        action: 'Verificare le condizioni e ripianificare i filari rimanenti.' });
    } else if (pauses.has(stage?.status)) {
      cases.push({ id: job.id, kind: 'meteo', sector: sectors[job.sector], detail: stage.reason.slice(0, 300),
        action: 'Controllare il meteo e confermare una finestra idonea per la ripresa.' });
    } else if (stage && stage.status !== 'Chiuso') {
      const next = {
        'Da verificare': 'Controllare i campioni dopo la pulizia e confermare l’esito.',
        'In esecuzione': 'Seguire i robot e controllare i rapporti a fine missione.',
        'In ricarica': 'Verificare la carica dei robot prima della ripresa.',
      };
      cases.push({ id: job.id, kind: 'lavoro', sector: sectors[job.sector],
        detail: stage.status + ' · ' + stage.rows + ' / ' + job.treatedRows + ' filari',
        action: next[stage.status] || 'Verificare la prossima finestra nel calendario interventi.' });
    }
  }
  for (const fault of view.faults) {
    if (fault.at <= at && at < fault.end) {
      cases.push({ id: fault.id, kind: 'guasto', sector: sectors[fault.sector],
        detail: 'Inverter in derating. L’allarme è ancora attivo.',
        action: 'Far verificare l’inverter al manutentore e controllare il ritorno alla potenza attesa.' });
    }
  }
  if (sample.missing >= 0) {
    const sector = sectors[sample.missing];
    cases.push({ id: 'SCADA-' + sector, kind: 'dati', sector,
      detail: 'Lettura inverter assente al campione corrente.',
      action: 'Verificare il flusso SCADA e attendere una lettura valida.' });
  }
  return { at: new Date(at).toISOString(), cases: cases.sort((a, b) => Number(a.kind === 'lavoro') - Number(b.kind === 'lavoro')) };
}

module.exports = { exceptions };
