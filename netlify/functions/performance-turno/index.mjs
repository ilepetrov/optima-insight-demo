import dataset from './turno-generato.mjs';
import project from './config.cjs';
import identity from './profilo-interno.cjs';
import year from './anno-generato.cjs';
import cl06 from './cl06-generato.cjs';
import cl06Wind from './cl06-vento-generato.cjs';
import annual from './anno-fossano.cjs';
import tickets from './lavoro-fossano.cjs';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const answer = (body, status = 200) => Response.json(body, { status, headers });

export default async function performanceTurno(request) {
  if (request.method !== 'GET') return answer({ error: 'Metodo non disponibile.' }, 405);
  const authorization = request.headers.get('Authorization') || '';
  const { status, access, error } = await identity.verifiedAccess(project, authorization, dataset.plant.siteId, 'performance');
  if (status !== 200) return answer({ error }, status);
  const url = new URL(request.url);
  const replay = annual.playbackOf(url.searchParams);
  if (url.searchParams.get('manutenzione') === '1') {
    if (replay) return answer({ error: 'La Manutenzione non si apre durante il collaudo.' }, 400);
    const view = annual.manutenzione(year, year.epoch, url, 'performance');
    if (!view) return answer({ error: 'Giorno fuori dal calendario di Fossano.' }, 404);
    return answer({ ...view, work: await tickets.statiDi(project, authorization, view.ticket.map(item => item.id), 'performance') });
  }
  if (replay) {
    const demo = await annual.collaudo(replay === 'cl06-vento' ? cl06Wind : cl06, url, 'performance', project, authorization);
    return answer(demo.body ? { ...demo.body, access } : { error: demo.error }, demo.status);
  }
  if (url.searchParams.get('periodo') === '1') {
    const summary = annual.period(year, url.searchParams);
    return summary ? answer(summary) : answer({ error: 'Scegli un periodo valido nel calendario di Fossano.' }, 400);
  }
  if (url.searchParams.get('anno') === '1') {
    const view = annual.calendar(year, year.epoch, url, 'performance');
    if (!view) return answer({ error: 'Giorno fuori dal calendario di Fossano.' }, 404);
    return answer({ ...view, access, work: await tickets.stati(project, authorization, view, 'performance') });
  }
  const scenario = url.searchParams.get('scenario');
  if (scenario && scenario !== dataset.scenario) return answer({ error: 'Il turno richiesto appartiene a un’altra versione.' }, 404);
  return answer({ viewer: access.name || 'Solar OAK', dataset, access });
}
