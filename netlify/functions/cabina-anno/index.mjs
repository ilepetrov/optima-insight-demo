import run from './anno-generato.cjs';
import cl06 from './cl06-generato.cjs';
import cl06Wind from './cl06-vento-generato.cjs';
import annual from './anno-fossano.cjs';
import project from './config.cjs';
import identity from './profilo-interno.cjs';
import tickets from './lavoro-fossano.cjs';
import handover from './eccezioni-fossano.cjs';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export default async function cabinaAnno(request) {
  const url = new URL(request.url);
  const replay = annual.playbackOf(url.searchParams);
  const handoff = url.searchParams.get('consegne') === '1' && replay !== 'cl06';
  const authorization = request.headers.get('Authorization') || '';
  if (url.searchParams.get('manutenzione') === '1') {
    if (request.method !== 'GET') return Response.json({ error: 'Metodo non disponibile.' }, { status: 405, headers });
    if (replay) return Response.json({ error: 'La Manutenzione non si apre durante il collaudo.' }, { status: 400, headers });
    let access;
    // senza gettone è la simulazione, senza scritture; con pilota=1 servono l'accesso e lo stato dei ticket
    if (url.searchParams.get('pilota') === '1') {
      const result = await identity.verifiedAccess(project, authorization, 'demo-fossano-5mwp', 'cabina');
      if (result.status !== 200) return Response.json({ error: result.error }, { status: result.status, headers });
      access = result.access;
    }
    const view = annual.manutenzione(run, run.epoch, url, 'cabina');
    if (!view) return Response.json({ error: 'Giorno fuori dal calendario di Fossano.' }, { status: 404, headers });
    if (!access) return Response.json(view, { headers });
    const work = await tickets.statiDi(project, authorization, view.ticket.map(item => item.id), 'cabina');
    return Response.json({ ...view, access, work }, { headers });
  }
  if (!replay && url.searchParams.get('periodo') === '1') {
    if (request.method !== 'GET') return Response.json({ error: 'Metodo non disponibile.' }, { status: 405, headers });
    const access = await identity.verifiedAccess(project, authorization, 'demo-fossano-5mwp', 'cabina');
    if (access.status !== 200) return Response.json({ error: access.error }, { status: access.status, headers });
    const summary = annual.period(run, url.searchParams);
    return summary ? Response.json(summary, { headers })
      : Response.json({ error: 'Scegli un periodo valido nel calendario di Fossano.' }, { status: 400, headers });
  }
  if (!replay && url.searchParams.get('banco') === '1') {
    const { status, body, error } = await tickets.banco(project, request, url);
    return Response.json(body || { error }, { status, headers });
  }
  if (!replay && url.searchParams.get('gestione') === '1') {
    const { status, body, error } = await tickets.operazione(project, request, url);
    return Response.json(body || { error }, { status, headers });
  }
  if (!replay && url.searchParams.get('piano') === '1') {
    const { status, body, error } = await tickets.pianificazione(project, request, url);
    return Response.json(body || { error }, { status, headers });
  }
  if (!replay && handoff) {
    const current = annual.calendar(run, run.epoch, new URL(url.origin), 'cabina');
    const { status, body, error } = await tickets.consegne(project, request, url, handover.exceptions(current));
    return Response.json(body || { error }, { status, headers });
  }
  if (request.method !== 'GET' && !(handoff && request.method === 'POST')) {
    return Response.json({ error: 'Metodo non disponibile.' }, { status: 405, headers });
  }
  if (handoff && request.method === 'POST' && request.headers.get('Origin') !== url.origin) {
    return Response.json({ error: 'Richiesta non autorizzata.' }, { status: 403, headers });
  }
  let access;
  if (replay || url.searchParams.get('pilota') === '1') {
    const result = await identity.verifiedAccess(project, authorization, 'demo-fossano-5mwp', 'cabina');
    if (result.status !== 200) return Response.json({ error: result.error }, { status: result.status, headers });
    access = result.access;
  }
  if (replay) {
    const { status, body, error } = await annual.collaudo(replay === 'cl06-vento' ? cl06Wind : cl06, url, 'cabina', project, authorization);
    if (body && handoff) {
      const result = await tickets.consegne(project, request, url, handover.exceptions(body), replay);
      return Response.json(result.body || { error: result.error }, { status: result.status, headers });
    }
    return Response.json(body ? { ...body, access } : { error }, { status, headers });
  }
  const view = annual.calendar(run, run.epoch, url, 'cabina');
  if (!view) return Response.json({ error: 'Giorno fuori dal calendario di Fossano.' }, { status: 404, headers });
  if (!access) return Response.json(view, { headers });
  const [work, agenda] = await Promise.all([
    tickets.stati(project, authorization, view, 'cabina'),
    tickets.agenda(project, authorization, 2800),
  ]);
  return Response.json({ ...view, access, work, agenda: agenda.body?.orders ?? null }, { headers });
}
