(() => {
  const sectors = 'ABCDE';
  const origins = { simulazione: 'Simulazione', misurato: 'Dati misurati', stima: 'Stima' };
  const routes = {
    cabina: '/cabina_di_regia?modalita=simulazione',
    performance: '/performance',
    customer: '/portale-cliente',
  };
  const percent = new Intl.NumberFormat('it-IT', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const presentAt = (time, cutoff) => Number.isFinite(time) && time <= cutoff;

  function record(view, reference) {
    const cutoff = Math.min(view.ledgerTime, view.day.end - 1);
    const job = reference
      ? view.jobs.find(item => item.id === reference || item.mission === reference)
      : view.jobs.findLast(item => !presentAt(item.verifiedAt, cutoff)) || view.lastProof;
    if (!job) return null;

    const complete = presentAt(job.complete, cutoff);
    const checked = presentAt(job.verifiedAt, cutoff);
    const result = checked && Number.isFinite(job.gain);
    const before = job.before;
    const after = result ? job.after : null;
    const comparison = result && [before?.treated, before?.control, after?.treated, after?.control].every(Number.isFinite)
      ? { before, after, withoutCleaning: before.treated + (after.control - before.control) }
      : null;
    const windows = (job.verificationSamples || []).filter(sample => presentAt(sample.at + sample.minutes * 60000, cutoff));
    const reports = job.board?.reports.filter(report => presentAt(report.endedAt, cutoff));
    const lastReport = reports && reports.length === job.board.reports.length ? Math.max(...reports.map(report => report.endedAt)) : null;
    const outcome = result ? job.outcome || 'registrato'
      : checked || (complete && view.closed) ? 'inconcludente'
      : complete ? 'in_verifica' : 'in_attesa';

    return {
      id: job.id, mission: job.mission, sector: sectors[job.sector],
      site: view.payload.site, origin: view.calendar.origin, sampleAt: cutoff,
      openedAt: job.at, finishedAt: complete ? job.complete : lastReport, checkedAt: checked ? job.verifiedAt : null,
      rows: job.stage.rows, treatedRows: job.treatedRows, controlRows: job.controlRows,
      execution: job.stage.status, outcome, handling: view.payload.work?.[job.id || job.mission],
      gain: result ? job.gain : null,
      recoveryWh: result && Number.isFinite(job.verificationWh) ? job.verificationWh : null,
      comparison, windows, reports,
      stages: job.stages.filter(stage => presentAt(stage.at, cutoff)),
    };
  }

  function href(role, view, job) {
    const reference = role === 'customer' ? job.mission : job.id || job.mission;
    const route = role === 'cabina' && view.payload.access ? '/cabina_di_regia?modalita=pilota' : routes[role];
    return window.SolarOakAnno.calendarHref(route, view, reference) + '#scheda-verifica';
  }

  function comparisonMarkup(entry, role) {
    if (role === 'customer') return '';
    const { esc, points } = window.SolarOakAnno;
    const { comparison, gain } = entry;
    const title = role === 'performance' ? 'Confronto con e senza pulizia' : 'Resa normalizzata dei filari';
    if (!comparison) {
      const waiting = role === 'cabina' ? 'Servono letture valide di entrambi i gruppi prima e dopo la pulizia.' : 'Il confronto sarà disponibile dopo la verifica.';
      const message = entry.checkedAt ? 'Dati di confronto non disponibili.' : waiting;
      return `<section class="scheda-sezione"><h3>${title}</h3><p class="scheda-nota">${message}</p></section>`;
    }

    const { before, after, withoutCleaning } = comparison;
    const treated = Number.isFinite(entry.treatedRows) ? entry.treatedRows + ' filari trattati' : 'Filari trattati';
    const control = Number.isFinite(entry.controlRows) ? entry.controlRows + ' filari di controllo' : 'Filari di controllo';
    const rows = [
      [treated, percent.format(before.treated), percent.format(after.treated)],
      [control, percent.format(before.control), percent.format(after.control)],
    ];
    return `<section class="scheda-sezione">
      <h3>${title}</h3>
      ${role === 'cabina' ? '<p class="scheda-nota">I filari di controllo restano senza pulizia. La loro variazione aiuta a isolare l’effetto dell’intervento dalle condizioni del turno.</p>' : ''}
      ${role === 'performance' ? `<dl class="scheda-confronto">
        <div><dt>Senza pulizia · stima</dt><dd>${percent.format(withoutCleaning)}</dd></div>
        <div><dt>Con pulizia</dt><dd>${percent.format(after.treated)}</dd></div>
        <div><dt>Differenza normalizzata</dt><dd>${points(gain)}</dd></div>
      </dl><p class="scheda-nota">La stima senza pulizia applica ai filari trattati la variazione osservata sui filari di controllo.</p>` : ''}
      <div class="calendar-scroll">
        <table class="calendar-table" aria-label="Confronto della resa normalizzata">
          <thead><tr><th scope="col">Gruppo</th><th scope="col">Prima</th><th scope="col">Dopo</th></tr></thead>
          <tbody>${rows.map(([label, first, last]) => `<tr><th scope="row">${esc(label)}</th><td>${first}</td><td>${last}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </section>`;
  }

  function markup(view, reference, role) {
    const { when, points, kwh, esc, short } = window.SolarOakAnno;
    const entry = record(view, reference);
    if (!entry) return `<p class="scheda-nota">${reference ? 'Scheda non disponibile per il campione corrente.' : 'Nessun intervento registrato per questo campione.'}</p>`;

    const internal = role !== 'customer';
    const simulated = entry.origin === 'simulazione';
    const labels = {
      confermato: simulated ? 'Recupero verificato nel modello' : 'Recupero verificato',
      sotto_soglia: 'Beneficio incrementale sotto soglia',
      registrato: 'Verifica registrata',
      inconcludente: 'Verifica inconcludente',
      in_verifica: 'Recupero in verifica',
      in_attesa: 'In attesa della conclusione dei lavori',
    };
    const trace = [internal ? entry.id : null, entry.mission, entry.sector && 'Settore ' + entry.sector].filter(Boolean).join(' · ');
    const count = entry.treatedRows == null ? entry.rows : entry.rows + ' / ' + entry.treatedRows;
    const replay = view.calendar.replay;
    const energy = entry.recoveryWh != null ? kwh(entry.recoveryWh)
      : replay ? 'In attesa della verifica' : 'Dato non disponibile';
    const windowMinutes = entry.windows.reduce((total, sample) => total + sample.minutes, 0);
    const latest = view.lastProof?.mission !== entry.mission ? view.lastProof : null;
    const nextRole = role === 'cabina' ? 'performance' : role === 'performance' ? 'customer' : null;

    return `<div class="scheda-meta" data-missione="${esc(entry.mission)}" data-sito="${esc(entry.site?.id)}">
        <strong>${esc(trace)}</strong><span>${esc(origins[entry.origin] || 'Origine non disponibile')} · ${esc(entry.site?.name)}</span>
      </div>
      ${latest || nextRole ? `<nav class="scheda-azioni" aria-label="Collegamenti della scheda">
        ${latest ? `<a href="${esc(href(role, view, latest))}">Ultimo intervento verificato · ${esc(latest.mission)}</a>` : ''}
        ${nextRole ? `<a href="${esc(href(nextRole, view, entry))}">${nextRole === 'performance' ? 'Apri in Performance' : 'Apri nel Portale Cliente'}</a>` : ''}
        ${role === 'cabina' && replay?.id === 'cl06-vento' ? '<a href="#passaggio-consegne">Passaggio di consegne</a>' : ''}
      </nav>` : ''}
      <dl class="scheda-dati">
        <div><dt>Stato del lavoro</dt><dd>${esc(entry.execution)}</dd></div>
        ${entry.handling?.claimed ? `<div><dt>Presa in carico</dt><dd>${internal ? esc(entry.handling.owner) : 'Solar OAK'}</dd></div>` : ''}
        <div><dt>Esito della verifica</dt><dd>${labels[entry.outcome]}</dd></div>
        <div><dt>Filari trattati</dt><dd>${esc(count)}</dd></div>
        ${entry.reports ? `<div><dt>Rapporti RoboClean</dt><dd>${entry.reports.length} / 2 ricevuti · software di bordo in simulazione</dd></div>` : ''}
        <div><dt>Apertura</dt><dd>${when(entry.openedAt)}</dd></div>
        <div><dt>Fine missione</dt><dd>${entry.finishedAt == null ? 'In attesa' : when(entry.finishedAt)}</dd></div>
        <div><dt>Verifica</dt><dd>${entry.checkedAt == null ? 'In attesa' : when(entry.checkedAt)}</dd></div>
        ${entry.checkedAt != null ? `<div><dt>Variazione sui filari trattati</dt><dd>${entry.gain == null ? 'Dato non disponibile' : points(entry.gain)}</dd></div>` : ''}
        ${role === 'cabina' ? `<div><dt>Energia recuperata durante la verifica</dt><dd>${entry.checkedAt == null ? 'In attesa della verifica' : energy}</dd></div>`
          : replay || (internal && entry.checkedAt != null) ? `<div><dt>Energia nella finestra di verifica</dt><dd>${energy}</dd></div>` : ''}
      </dl>
      ${internal && entry.reports?.length ? `<section class="scheda-sezione"><h3>Rapporti di bordo ricevuti</h3>
        <ul class="scheda-intervalli">${entry.reports.map(report => `<li>${esc(report.unitId)} · ${esc(report.rows)} filari · ${when(report.endedAt)} · ${esc(report.reportId)}</li>`).join('')}</ul>
      </section>` : ''}
      ${comparisonMarkup(entry, role)}
      ${internal && entry.windows.length ? `<section class="scheda-sezione">
        <h3>Intervalli validi per la verifica</h3><p class="scheda-nota">${windowMinutes} minuti validi</p>
        <ul class="scheda-intervalli">${entry.windows.map(sample => `<li>${when(sample.at)} – ${short.format(sample.at + sample.minutes * 60000)}</li>`).join('')}</ul>
      </section>` : ''}
      ${internal ? `<section class="scheda-sezione"><h3>Cronologia dell’intervento</h3>
        <ol class="scheda-cronologia">${entry.stages.map(stage => `<li>
          <time>${when(stage.at)}</time><div><strong>${esc(stage.status)}</strong><p>${esc(stage.reason)}</p></div>
        </li>`).join('')}</ol>
      </section>` : ''}`;
  }

  if (typeof module === 'object' && module.exports) module.exports = { record };
  else window.SolarOakVerifica = { markup, href };
})();
