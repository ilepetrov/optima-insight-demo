import dataset from './turno-generato.mjs';
import insights from './performance-dati.cjs';
import project from './config.cjs';
import identity from './profilo-interno.cjs';
import year from './anno-generato.cjs';
import cl06 from './cl06-generato.cjs';
import cl06Wind from './cl06-vento-generato.cjs';
import annual from './anno-fossano.cjs';
import tickets from './lavoro-fossano.cjs';

const cookieName = '__Host-solar-oak-portale';
const lifetime = 60 * 60;
const siteId = dataset.plant.siteId;
const publicInfo = {
  site: { id: siteId, name: dataset.plant.name, mwp: dataset.plant.mwp },
  source: 'simulazione', scenario: dataset.scenario,
};
const firstPlan = dataset.statuses.find(item => item.status === 'Pianificato');
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function answer(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...headers, ...extra } });
}

function sessionToken(request) {
  const entry = (request.headers.get('Cookie') || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(cookieName + '='));
  const value = entry ? entry.slice(cookieName.length + 1) : '';
  return value.startsWith('account:') ? value.slice('account:'.length) : value;
}

function cookie(token, maxAge) {
  return cookieName + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + maxAge;
}

function accountError(status) {
  const messages = {
    401: 'Sessione scaduta. Entra di nuovo con il tuo account Solar OAK.',
    403: 'Questo account non ha accesso al parco.',
    503: 'Verifica dell’account temporaneamente non disponibile. Riprova.',
  };
  return answer({ error: messages[status] }, status);
}

function customerDetails(state) {
  const available = firstPlan && state.at >= firstPlan.at;
  const completed = ['Da verificare', 'Chiuso'].includes(state.status?.status);
  const active = state.status?.status === 'In esecuzione';
  const paused = state.status?.status === 'Sospeso per vento';
  const intervention = available ? {
    id: dataset.ticket.mission, title: 'Pulizia a secco dei moduli', sector: dataset.ticket.sector,
    status: completed ? 'Completata' : paused ? 'Sospesa per vento' : active ? 'In corso' : 'Pianificata',
    rows: dataset.ticket.treated.length,
    completedAt: completed ? Math.max(...state.reports.map(report => report.minute)) : null,
  } : null;
  return {
    intervention,
    recovery: {
      status: state.verified ? 'Verificato' : completed ? 'In verifica' : 'In attesa',
      kwh: state.recovered, gainPp: state.gain === null ? null : state.gain * 100,
      minutes: state.verified ? state.last.afterMinutes : null,
      treated: state.verified ? dataset.ticket.treated.length : null,
      control: state.verified ? dataset.ticket.control.length : null,
      verifiedAt: state.verified ? dataset.evidence.verifiedAt : null,
    },
  };
}

function customerView(query, at) {
  const turn = insights.selection(dataset, new URLSearchParams({ turn: query.get('turn') || '' })).turn;
  const state = insights.snapshot(dataset, at);
  return {
    ...publicInfo, turn, ...customerDetails(state),
    period: { from: dataset.from, at: state.at, to: dataset.to },
    production: {
      mwh: state.samples.some(point => point.exported !== null) ? state.totals.exported / 1000 : null,
      series: state.samples.filter((point, index) => index % 8 === 0 || index === state.samples.length - 1)
        .map(point => ({ at: point.at, mw: point.exported })),
    },
  };
}

function customerTimeline() {
  let hasMeter = false;
  const production = dataset.samples.map(row => {
    hasMeter ||= row.exported !== null;
    return [row.exported, hasMeter ? row.energy : null];
  });
  const times = [dataset.from, ...dataset.statuses.map(item => item.at), dataset.evidence.verifiedAt];
  const stages = [...new Set(times.filter(Number.isFinite))].sort((a, b) => a - b)
    .map(at => ({ at, ...customerDetails(insights.snapshot(dataset, at)) }));
  return { ...publicInfo, period: { from: dataset.from, to: dataset.to, step: dataset.step }, production, stages };
}

export default async function portaleCliente(request) {
  const url = new URL(request.url);

  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return answer({ error: 'Richiesta non disponibile.' }, 403);
    let body;
    try {
      const content = await request.text();
      if (content.length > 1024) return answer({ error: 'Richiesta non valida.' }, 400);
      body = JSON.parse(content);
    } catch {
      return answer({ error: 'Richiesta non valida.' }, 400);
    }
    if (body?.action === 'logout') return answer({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
    if (body?.action === 'login-account') {
      const authorization = request.headers.get('Authorization') || '';
      const { status } = await identity.verifiedAccess(project, authorization, siteId, 'cliente');
      if (status !== 200) return accountError(status);
      const token = authorization.slice('Bearer '.length);
      if (token.length > 3800) return answer({ error: 'Impossibile avviare la sessione del Portale.' }, 400);
      return answer({ ok: true }, 200, { 'Set-Cookie': cookie(token, lifetime) });
    }
    return answer({ error: 'Accedi con un account personale.' }, 400);
  }

  if (request.method !== 'GET') return answer({ error: 'Metodo non disponibile.' }, 405, { Allow: 'GET, POST' });
  const authorization = 'Bearer ' + sessionToken(request);
  const { status, access } = await identity.verifiedAccess(project, authorization, siteId, 'cliente');
  if (status !== 200) return accountError(status);
  for (const site of url.searchParams.getAll('site').concat(url.searchParams.getAll('site_id'))) {
    if (site !== siteId) return answer({ error: 'Parco non disponibile.' }, 404);
  }
  const replay = annual.playbackOf(url.searchParams);
  if (url.searchParams.get('manutenzione') === '1') {
    if (replay) return answer({ error: 'La Manutenzione non si apre durante il collaudo.' }, 400);
    // vista del cliente: niente rilevazione, immagine né file ferme, e niente stato interno dei ticket
    const view = annual.manutenzione(year, year.epoch, url, 'customer');
    return view ? answer(view) : answer({ error: 'Giorno fuori dal calendario di Fossano.' }, 404);
  }
  if (replay) {
    const demo = await annual.collaudo(replay === 'cl06-vento' ? cl06Wind : cl06, url, 'customer', project, authorization);
    return answer(demo.body || { error: demo.error }, demo.status);
  }
  if (url.searchParams.get('periodo') === '1') {
    const summary = annual.period(year, url.searchParams, { diagnostics: false });
    return summary ? answer(summary) : answer({ error: 'Scegli un periodo valido nel calendario di Fossano.' }, 400);
  }
  if (url.searchParams.get('anno') === '1') {
    const view = annual.calendar(year, year.epoch, url, 'customer');
    if (!view) return answer({ error: 'Giorno fuori dal calendario di Fossano.' }, 404);
    return answer({ ...view, canManageUsers: access.role === 'admin',
      work: await tickets.stati(project, authorization, view, 'cliente') });
  }
  const scenario = url.searchParams.get('scenario');
  if (scenario && scenario !== dataset.scenario) return answer({ error: 'Turno non disponibile.' }, 404);
  if (url.searchParams.get('live') === '1') return answer(customerTimeline());
  const requested = url.searchParams.get('at');
  const at = requested === null ? dataset.to : Number(requested);
  if (!Number.isFinite(at) || at < dataset.from || at > dataset.to) return answer({ error: 'Periodo non disponibile.' }, 400);
  return answer(customerView(url.searchParams, at));
}
