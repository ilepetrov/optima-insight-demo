(() => {
  const RAD = Math.PI / 180;
  const LAT = 44.55, LON = 7.73; // Fossano, fisso

  // Parco a inseguitori monoassiali nord-sud (asse 180 = sud).
  // Limiti ±60° e angolo di protezione dalla grandine 60°: dichiarazioni del produttore Nextracker
  // (NX Horizon), lette solo negli estratti di una ricerca web sulla scheda 2023 (campo di rotazione ±60°,
  // opzione ±50°; stow antigrandine 60°) e sull'eBook meteo. I PDF NON sono stati letti per intero:
  // numeri non verificati sulla fonte, da controllare prima di usarli fuori dal parco di prova.
  // https://files-backend.assets.thrillshare.com/documents/asset/uploaded_file/3739/Toh/73821d4b-5899-429f-8bf3-07efab4727d0/08.-c.-Racking-Tracker-Data-Sheet-nxt_NX_Horizon_Datasheet_v2_2023-Hoosick-West-Solar.pdf
  // https://www.ampacity.com/wp-content/uploads/2023/12/nxt-weather-ebook-r7-2.pdf
  // Gli altri valori sono scelte di progetto, non misure: night 0°, minElevation 5°, tolerance 3°.
  // gcr = due fasce da 1,956 m su un passo di 9,8 m (la prova del compito 4 lo confronta con la geometria).
  const TRACKER = { axisAzimuth: 180, axisTilt: 0, slope: 0, min: -60, max: 60, night: 0, stow: 60, minElevation: 5, tolerance: 3, gcr: (2 * 1.956) / 9.8 };

  // Sole: equazioni NOAA «General Solar Position Calculations» (anno frazionario, equazione del
  // tempo, declinazione, angolo orario). Senza rifrazione atmosferica: non serve per i valori di
  // controllo (massimo 21 giu ≈ 68,9°, 21 dic ≈ 22,0°). Azimut da nord in senso orario.
  function sunAt(ms) {
    const d = new Date(ms);
    const inizioAnno = Date.UTC(d.getUTCFullYear(), 0, 1);
    const giorno = Math.floor((ms - inizioAnno) / 86400000) + 1;
    const ore = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600 + d.getUTCMilliseconds() / 3600000;
    const g = 2 * Math.PI / 365 * (giorno - 1 + (ore - 12) / 24);
    const eqTempo = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
      - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
      + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const tempoSolare = ore * 60 + eqTempo + 4 * LON; // minuti, fuso 0
    const ha = (tempoSolare / 4 - 180) * RAD;
    const lat = LAT * RAD;
    const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
    const azimuth = (Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / RAD + 180) % 360;
    return { elevation: Math.asin(Math.max(-1, Math.min(1, sinEl))) / RAD, azimuth };
  }

  // Porta di public.manutenzione_angolo_tracker (backtracking). Positivo = verso ovest.
  // Come la funzione SQL (STRICT): un ingresso mancante dà null, mai 0.
  function trackerAngle(elevation, azimuth, { axisAzimuth, axisTilt, slope, gcr, min, max } = {}) {
    const v = [elevation, azimuth, axisAzimuth, axisTilt, slope, gcr, min, max];
    if (!v.every(x => typeof x === 'number' && Number.isFinite(x))) return null;
    const az = (azimuth - axisAzimuth) * RAD, e = elevation * RAD, t = axisTilt * RAD;
    const ideale = Math.atan2(Math.cos(e) * Math.sin(az), Math.sin(e) * Math.cos(t) + Math.cos(e) * Math.cos(az) * Math.sin(t)) / RAD;
    const luce = Math.abs(Math.cos((ideale - slope) * RAD) / (gcr * Math.cos(slope * RAD)));
    const grezzo = ideale - Math.sign(ideale) * Math.acos(Math.min(1, luce)) / RAD;
    const x = Math.max(min, Math.min(max, grezzo));
    // arrotondamento a 2 decimali come numeric di Postgres (mezzi lontano da zero); + 0 toglie il -0
    return Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100 + 0;
  }

  // Coseno dell'angolo d'incidenza su una fila nord-sud ruotata di `rotation` gradi (+ = ovest).
  function cosIncidence(sun, rotation) {
    const el = sun.elevation * RAD, az = sun.azimuth * RAD, rot = rotation * RAD;
    return Math.max(0, Math.cos(rot) * Math.sin(el) - Math.sin(rot) * Math.cos(el) * Math.sin(az));
  }

  const api = { sunAt, trackerAngle, cosIncidence, TRACKER };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.SolarOakTracker = api;
})();
