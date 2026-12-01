(() => {
  const moments = {
    end: 'Turno completato',
    cabina: 'Istante della Cabina',
  };
  const categories = [
    { key: 'soil', label: 'Sporco · settore C' },
    { key: 'inverter', label: 'Derating inverter · INV-04' },
    { key: 'grid', label: 'Limite di rete' },
    { key: 'residual', label: 'Residuo da attribuire' },
  ];
  const zero = () => Object.fromEntries(categories.map(item => [item.key, 0]));

  function timeLabel(minute, withSeconds = false) {
    const seconds = Math.round(minute * 60);
    const day = Math.floor(seconds / 86400) + 1;
    const value = seconds % 86400;
    const digits = number => String(number).padStart(2, '0');
    const time = digits(Math.floor(value / 3600)) + ':' + digits(Math.floor(value / 60) % 60);
    return 'G' + day + ' ' + time + (withSeconds ? ':' + digits(value % 60) : '');
  }

  function selection(dataset, query) {
    const ticket = query.get('ticket') || dataset.ticket.id;
    if (ticket !== dataset.ticket.id) throw new Error('Il ticket richiesto non è disponibile per questo parco.');
    const raw = query.get('at');
    const requested = raw === null || raw.trim() === '' ? NaN : Number(raw);
    const at = Number.isFinite(requested) && requested >= dataset.from && requested <= dataset.to
      ? Math.floor(requested / dataset.step) * dataset.step : null;
    const trace = query.get('turn');
    const turn = trace && /^[a-z0-9]+-[1-9]\d{0,8}$/i.test(trace) ? trace : null;
    return { at, turn, mode: at === null || query.get('view') === 'finale' ? 'end' : 'cabina' };
  }

  function snapshot(dataset, to) {
    const horizon = Math.min(dataset.to, Math.max(dataset.from, to));
    const samples = dataset.samples.filter(row => row.at <= horizon);
    const last = samples.at(-1);
    const totals = { expected: 0, exported: 0, gap: 0, missingInverterMinutes: 0, coveredMinutes: 0, losses: zero() };
    for (const row of samples.slice(1)) {
      if (row.missingInverters > 0) totals.missingInverterMinutes += dataset.step;
      if (row.exported === null || row.expected === null) continue;
      totals.coveredMinutes += dataset.step;
      const kwh = dataset.step * 1000 / 60;
      totals.expected += row.expected * kwh;
      totals.exported += row.exported * kwh;
      for (const { key } of categories) totals.losses[key] += row.losses[key] * kwh;
    }
    totals.gap = totals.expected - totals.exported;
    const proof = dataset.evidence;
    const verified = proof.verifiedAt !== null && last.at >= proof.verifiedAt;
    const status = dataset.statuses.filter(item => item.at <= last.at).at(-1) || null;
    return {
      at: last.at, samples, last, totals, status,
      before: proof.beforeAt !== null && last.at >= proof.beforeAt ? proof.before : null,
      after: verified ? proof.after : null,
      gain: verified ? proof.gain : null,
      recovered: verified ? proof.recoveredKwh : null,
      verified,
      events: dataset.events.filter(event => event.minute <= last.at),
      reports: dataset.reports.filter(report => report.minute <= last.at && report.kind === 'clean'),
    };
  }

  function customerSnapshot(timeline, position) {
    const { site, scenario, source, period, production, stages } = timeline;
    const { from, step, to } = period;
    const at = Math.max(from, Math.min(position.at, to));
    const last = Math.floor((at - from) / step);
    const series = [];
    for (let index = 0; index < last; index += 8) {
      series.push({ at: from + index * step, mw: production[index][0] });
    }
    series.push({ at, mw: production[last][0] });
    const { intervention, recovery } = stages.findLast(item => item.at <= at);
    return { site, scenario, source, turn: position.turn, period: { from, to, at },
      production: { mwh: production[last][1], series }, intervention, recovery };
  }

  const api = { categories, moments, selection, snapshot, timeLabel, customerSnapshot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SolarOakPerformanceData = api;
})();
