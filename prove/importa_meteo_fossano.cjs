const { readFileSync } = require('node:fs');

const [, , pvgis, power] = process.argv;
if (!pvgis || !power) throw new Error('Specifica i file JSON di PVGIS e NASA POWER');

const solar = JSON.parse(readFileSync(pvgis, 'utf8'));
const rain = JSON.parse(readFileSync(power, 'utf8')).properties.parameter.PRECTOTCORR;
const start = Date.UTC(2022, 11, 31, 23);
const hours = 365 * 24;
const hourMs = 3600000;
const values = [];
for (const row of solar.outputs.hourly) {
  const time = row.time;
  const at = Date.parse(`${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)}T${time.slice(9, 11)}:00:00Z`);
  if (at < start || at >= start + hours * hourMs) continue;
  if (at !== start + values.length * hourMs) throw new Error('Ora mancante o duplicata in PVGIS');
  const sample = [row['G(i)'], row.T2m, row.WS10m];
  if (!sample.every(Number.isFinite) || sample[0] < 0 || sample[2] < 0) throw new Error('Campione PVGIS non valido');
  values.push(sample.map(number => Math.round(number * 10) / 10));
}
if (values.length !== hours) throw new Error('L’anno deve contenere 8760 ore');

const precipitation = Array.from({ length: 365 }, (_, day) => {
  const key = new Date(Date.UTC(2023, 0, day + 1)).toISOString().slice(0, 10).replaceAll('-', '');
  const value = rain[key];
  if (!Number.isFinite(value) || value < 0) throw new Error('Precipitazione assente per ' + key);
  return value;
});

process.stdout.write(JSON.stringify({ year: 2023, start, coordinates: [44.55, 7.73],
  radiationSource: 'PVGIS 5.3 · ERA5 · piano 25° a sud', rainSource: 'NASA POWER · PRECTOTCORR giornaliero UTC',
  units: ['W/m² sul piano', '°C', 'm/s'], hours: values, precipitation }) + '\n');
