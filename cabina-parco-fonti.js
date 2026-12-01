(() => {
  const numero = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const dataMs = value => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;

  function inizioTurno() {
    const now = Math.floor(performance.timeOrigin + performance.now());
    let epoch = now;
    const key = 'solar-oak:cabina-investitori:origine';
    try {
      const previous = Number(sessionStorage.getItem(key));
      if (Number.isSafeInteger(previous) && previous > 0 && previous <= now) epoch = previous;
      else sessionStorage.setItem(key, String(now));
    } catch {
      // Una scheda senza storage conserva l'orologio fino alla chiusura.
    }
    return { clock: epoch - performance.timeOrigin, key: epoch.toString(36) };
  }

  function simulated(engine, origin = inizioTurno()) {
    const start = typeof origin === 'number' ? origin : origin.clock;
    const key = typeof origin === 'number' ? 'demo' : origin.key;
    let cycle = -1, simulation;
    return {
      mode: 'simulazione',
      read(now) {
        const { cycle: turn, minute } = engine.turnPosition((now - start) / 1000);
        if (turn !== cycle) {
          cycle = turn;
          simulation = engine.createSimulation();
        }
        return { ...simulation.advanceTo(minute), turn,
          turnId: key + '-' + (turn + 1), scenario: engine.scenario };
      },
    };
  }

  function operational(siteId, raw, now = Date.now()) {
    const scoped = name => Array.isArray(raw[name]) ? raw[name].filter(row => row?.site_id === siteId) : [];
    const site = raw.site?.site_id === siteId ? raw.site : {};
    const origin = [site.modo, ...scoped('origin').map(row => row.modo)];
    const banco = origin.includes('banco');
    const provenance = row => row.origine === 'simulato' || banco ? 'Simulato'
      : row.origine === 'reale' ? 'Reale' : 'Origine da verificare';
    const rows = scoped('rows').flatMap(row => {
      const coordinates = [row.x0, row.y0, row.x1, row.y1].map(numero);
      if (coordinates.includes(null) || (coordinates[0] === coordinates[2] && coordinates[1] === coordinates[3])) return [];
      const [x0, y0, x1, y1] = coordinates;
      return [{ id: row.filare_id, a: [x0, y0], b: [x1, y1], status: row.stato, faults: numero(row.difetti_aperti) }];
    });
    const points = rows.flatMap(row => [row.a, row.b]);
    const extent = points.reduce(([x0, y0, x1, y1], [x, y]) =>
      [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)],
      [Infinity, Infinity, -Infinity, -Infinity]);
    const bounds = points.length ? extent.map((value, index) => value + (index < 2 ? -10 : 10)) : null;
    const heartbeat = new Map(scoped('heartbeat').map(row => [row.robot_id, row]));
    const robots = new Map(scoped('robots').map(row => [row.robot_id, row]));
    const activeStates = new Set(['CLEAN', 'DEPLOY', 'RETRACT', 'TRANSFER']);
    const labels = { CLEAN: 'Pulizia', DEPLOY: 'Preparazione', RETRACT: 'Richiusura', TRANSFER: 'Trasferimento',
      STOW: 'In sicurezza', IDLE: 'Fermo', EMERGENZA: 'Emergenza' };
    const fleet = [...new Set([...robots.keys(), ...heartbeat.keys()])].map(id => {
      const report = heartbeat.get(id);
      const ts = dataMs(report?.ts);
      const age = ts === null ? null : (now - ts) / 1000;
      const fresh = age !== null && age >= -5 && age <= 15 && !(raw.errors || []).includes('v_robot_vivo');
      const x = fresh ? numero(report.x_m) : null, y = fresh ? numero(report.y_m) : null;
      const mapped = bounds && x !== null && y !== null && x >= bounds[0] && y >= bounds[1] && x <= bounds[2] && y <= bounds[3];
      const source = provenance(report || robots.get(id) || {});
      return {
        id, timestamp: ts, source, available: fresh, x: mapped ? x : null, y: mapped ? y : null,
        phase: fresh ? labels[report.stato] || report.stato || 'Stato assente' : report ? 'Telemetria non aggiornata' : 'In attesa di telemetria',
        alarm: fresh ? report.allarme : null, row: fresh ? report.filare_id : null,
        battery: fresh ? numero(report.batteria_pct) : null,
        missionId: fresh ? report.missione_id : null,
        active: fresh && !report.allarme && activeStates.has(report.stato),
      };
    });
    const cases = scoped('incidents').map(row => ({
      id: row.incident_id,
      label: row.kind,
      area: row.robot_id || siteId,
      priority: row.level === 'L3' ? 3 : row.level === 'L2' ? 2 : 1,
      owner: row.authorized_by,
      status: row.acknowledged_at ? 'Preso in carico' : 'Aperto',
      reason: row.summary,
      changed: dataMs(row.detected_at),
      source: provenance(row),
    }));
    const events = scoped('decisions').flatMap(row => {
      const at = dataMs(row.ts);
      return at === null ? [] : [{
        id: row.decision_id, minute: at, title: row.kind, detail: row.perche,
        actor: row.decided_by, missionId: row.mission_id, source: provenance(row),
      }];
    }).sort((a, b) => a.minute - b.minute);
    const production = scoped('production').flatMap(row => {
      const at = dataMs(row.giorno);
      const mwh = numero(row.mwh);
      return at === null || mwh === null ? [] : [{ at, mwh }];
    }).sort((a, b) => a.at - b.at);
    const reports = scoped('missions').map(row => ({
      missionId: row.mission_id, unitId: row.robot_id, minute: dataMs(row.notte),
      status: row.status, source: provenance(row), rows: numero(row.filari_assegnati), mode: row.mode,
    })).reverse();
    const stats = scoped('outcomes')[0];
    const meteo = scoped('meteo')[0];
    const errors = raw.errors || [];
    return {
      minute: now, site, siteId, banco, bounds, rows, fleet, cases, events, production, reports, errors,
      evidence: stats ? { checked: numero(stats.verificate), confirmed: numero(stats.confermate), total: numero(stats.decisioni) } : null,
      incidentsAvailable: Array.isArray(raw.incidents) && !errors.includes('v_incident_open'),
      gustForecast: numero(meteo?.raffica_max_ms),
      forecastAt: dataMs(meteo?.previsione_del),
      updatedAt: raw.updatedAt ?? null,
    };
  }

  function virtualReadings(view, sectors) {
    const { day, calendar } = view;
    const index = Math.min(view.count, day.samples.length - 1);
    const at = i => day.start + i * calendar.quarter;
    const hours = calendar.quarter / 3600000;
    const sources = [
      { id: 'meter', title: 'Contatore', source: 'Contatore virtuale di Fossano', definitions: [
        ['Energia immessa nel campione', 'kWh', row => Number.isFinite(row.export) ? row.export / 1000 : null],
      ] },
      { id: 'inverters', title: 'Inverter', source: 'Inverter virtuali dei settori di Fossano', definitions:
        sectors.map((sector, i) => [
          sector.inverter + ' · Settore ' + sector.id, 'kW',
          row => row.missing !== i && Number.isFinite(row.inverters?.[i]) ? row.inverters[i] / 1000 / hours : null,
        ]) },
      { id: 'weather', title: 'Meteo', source: 'Profilo meteo del gemello di Fossano', definitions: [
        ['Irraggiamento sui moduli', 'W/m²', row => row.poa],
        ['Temperatura dell’aria', '°C', row => row.air],
        ['Raffica', 'm/s', row => row.gust],
        ['Intensità della pioggia', 'mm/h', row => row.rain],
      ] },
    ];
    const groups = sources.map(({ id, title, source, definitions }) => {
      const readings = definitions.map(([label, unit, read]) => {
        let value = null, latest = null;
        const gaps = [];
        for (let i = 0; i <= index; i++) {
          const current = read(day.samples[i]);
          value = Number.isFinite(current) ? current : null;
          if (value !== null) latest = at(i);
          else {
            const prev = gaps.at(-1);
            if (prev?.through === at(i - 1)) {
              prev.through = at(i);
              prev.count++;
            } else gaps.push({ from: at(i), through: at(i), count: 1 });
          }
        }
        return { label, unit, value, latest, gaps };
      });
      const latest = readings.reduce((time, row) => row.latest !== null && (time === null || row.latest > time) ? row.latest : time, null);
      return { id, title, source, latest, readings };
    });
    return { at: at(index), intervalMinutes: calendar.quarter / 60000, groups };
  }

  const api = { simulated, operational, virtualReadings };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SolarOakFontiCabina = api;
})();
