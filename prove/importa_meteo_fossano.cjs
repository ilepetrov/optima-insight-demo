const { readFileSync } = require('node:fs');

// Uso: importa_meteo_fossano.cjs <pvgis.json> <nasa-power.json>
//      importa_meteo_fossano.cjs <pvgis.json> --pioggia-da <meteo-esistente.json>
//
// Fonte del sole: PVGIS 5.3 (servizio pubblico del Centro comune di ricerca), ERA5, tracker
// monoassiale orizzontale nord-sud, con le componenti. File scaricato con:
//   https://re.jrc.ec.europa.eu/api/v5_3/seriescalc?lat=44.55&lon=7.73&raddatabase=PVGIS-ERA5&startyear=2022&endyear=2023&trackingtype=1&components=1&outputformat=json
// Servono DUE anni (2022-2023) anche se se ne usa uno: l'anno simulato parte alla mezzanotte
// italiana (start = 2022-12-31 23:00 UTC), e l'ora 0 puo' venire solo dalla riga del 2022-12-31
// 23:30 UTC, che con startyear=2023 non c'e'. Le righe fuori dall'anno vengono scartate.
// PVGIS data ogni riga a hh:30 UTC (campione a meta' dell'ora hh:00-hh+1:00): l'importatore
// legge solo l'ora hh e riempie l'ora che comincia a hh:00 UTC; l'indice i dell'anno e' l'ora
// che comincia a start + i ore.
const [, , pvgis, second, third] = process.argv;
const rainFromMeteo = second === '--pioggia-da';
if (!pvgis || !second || (rainFromMeteo && !third)) {
  throw new Error('Specifica il JSON di PVGIS e, per la pioggia, il JSON di NASA POWER oppure --pioggia-da <file meteo>');
}

const solar = JSON.parse(readFileSync(pvgis, 'utf8'));
const start = Date.UTC(2022, 11, 31, 23);
const hours = 365 * 24;
const hourMs = 3600000;
const values = [];
const beam = [];
for (const row of solar.outputs.hourly) {
  const time = row.time;
  const at = Date.parse(`${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)}T${time.slice(9, 11)}:00:00Z`);
  if (at < start || at >= start + hours * hourMs) continue;
  if (at !== start + values.length * hourMs) throw new Error('Ora mancante o duplicata in PVGIS');
  // Sul tracker: diretta + diffusa + riflessa sul piano che segue il sole (trackingtype=1, components=1).
  const poa = row['Gb(i)'] + row['Gd(i)'] + row['Gr(i)'];
  const sample = [poa, row.T2m, row.WS10m];
  if (!sample.every(Number.isFinite) || !Number.isFinite(row['Gb(i)']) || row['Gb(i)'] < 0 || sample[0] < 0 || sample[2] < 0) {
    throw new Error('Campione PVGIS non valido');
  }
  const rounded = sample.map(number => Math.round(number * 10) / 10);
  const direct = Math.round(row['Gb(i)'] * 10) / 10;
  // La diretta non può superare il totale: l'arrotondamento a 0,1 non deve rompere il vincolo.
  beam.push(Math.min(direct, rounded[0]));
  values.push(rounded);
}
if (values.length !== hours) throw new Error('L’anno deve contenere 8760 ore');

let precipitation;
if (rainFromMeteo) {
  precipitation = JSON.parse(readFileSync(third, 'utf8')).precipitation;
  if (!Array.isArray(precipitation) || precipitation.length !== 365 || !precipitation.every(v => Number.isFinite(v) && v >= 0)) {
    throw new Error('Il file meteo non contiene 365 precipitazioni valide');
  }
} else {
  const rain = JSON.parse(readFileSync(second, 'utf8')).properties.parameter.PRECTOTCORR;
  precipitation = Array.from({ length: 365 }, (_, day) => {
    const key = new Date(Date.UTC(2023, 0, day + 1)).toISOString().slice(0, 10).replaceAll('-', '');
    const value = rain[key];
    if (!Number.isFinite(value) || value < 0) throw new Error('Precipitazione assente per ' + key);
    return value;
  });
}

process.stdout.write(JSON.stringify({ year: 2023, start, coordinates: [44.55, 7.73],
  radiationSource: 'PVGIS 5.3 · ERA5 · tracker monoassiale orizzontale nord-sud (trackingtype=1) · senza backtracking né ombre fra file',
  rainSource: 'NASA POWER · PRECTOTCORR giornaliero UTC',
  units: ['W/m² sul piano', '°C', 'm/s'], hours: values, beam, precipitation }) + '\n');
