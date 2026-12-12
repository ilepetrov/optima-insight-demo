const unavailable = { status: 503, error: 'Gestione ticket temporaneamente non disponibile.' };

async function call(project, authorization, rpc, params, timeout = 7500) {
  if (authorization.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) {
    return { status: 401, error: 'Accedi alla Cabina pilota.' };
  }
  try {
    const response = await fetch(project.authUrl + '/rest/v1/rpc/' + rpc, {
      method: 'POST',
      headers: { apikey: project.publishableKey, Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify(params), signal: AbortSignal.timeout(timeout), redirect: 'error',
    });
    const body = await response.json().catch(() => null);
    if (response.ok && body && typeof body === 'object' && !Array.isArray(body)) return { status: 200, body };
    const status = { '22023': 400, '22P02': 400, '42501': 403, P0002: 404, PT409: 409 }[body?.code];
    if (response.status === 401 && !status) return { status: 401, error: 'Sessione scaduta. Accedi di nuovo.' };
    if (status) return { status, error: body.code === '22P02' ? 'Dati della richiesta non validi.' : body.message };
    return unavailable;
  } catch {
    return unavailable;
  }
}

async function statiDi(project, authorization, refs, audience) {
  const unique = [...new Set(refs.filter(Boolean))];
  if (!unique.length) return {};
  const result = await call(project, authorization, 'fossano_ticket_stati', { p_refs: unique, p_view: audience }, 2800);
  return result.body ?? null;
}

// Stati di tutti i ticket che la vista mostra: pulizie, guasti e, tranne che al cliente, i TRK e SFA della
// manutenzione. Un ticket non chiesto resterebbe «Da prendere in carico» anche se qualcuno l'ha preso.
function stati(project, authorization, view, audience) {
  const customer = audience === 'cliente';
  return statiDi(project, authorization, [view, view.next].filter(Boolean).flatMap(part => [
    ...part.jobs.map(job => customer ? job.mission : job.id),
    ...(customer ? [] : [...(part.faults || []), ...(part.maintenance?.ticket || [])].map(item => item.id)),
  ]), audience);
}

async function operazione(project, request, url) {
  if (!['GET', 'POST'].includes(request.method)) return { status: 405, error: 'Metodo non disponibile.' };
  const ticket = url.searchParams.get('ticket') || '';
  if (!/^(RESA-\d{2,3}|INV-\d{3}|TRK-\d{3}|SFA-\d{3})$/.test(ticket)) return { status: 400, error: 'Identificativo del ticket non valido.' };
  const params = { p_ticket: ticket, p_action: 'read' };
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return { status: 403, error: 'Richiesta non autorizzata.' };
    let body;
    try {
      const text = await request.text();
      if (text.length > 8500) throw new Error();
      body = JSON.parse(text);
      if (!['claim', 'note'].includes(body?.action)) throw new Error();
    } catch {
      return { status: 400, error: 'Dati della richiesta non validi.' };
    }
    params.p_action = body.action;
    if (body.action === 'note') {
      params.p_note = body.note;
      params.p_next = body.next;
      params.p_request = body.requestId;
    }
  }
  return call(project, request.headers.get('Authorization') || '', 'fossano_ticket_operazioni', params);
}

async function agenda(project, authorization, timeout) {
  return call(project, authorization, 'fossano_pianificazione', { p_action: 'agenda' }, timeout);
}

async function pianificazione(project, request, url) {
  if (!['GET', 'POST'].includes(request.method)) return { status: 405, error: 'Metodo non disponibile.' };
  const ticket = url.searchParams.get('ticket') || '';
  const authorization = request.headers.get('Authorization') || '';
  if (!ticket && request.method === 'GET') return agenda(project, authorization);
  if (!/^RESA-\d{2,3}$/.test(ticket)) return { status: 400, error: 'Identificativo di pulizia non valido.' };
  const params = { p_ticket: ticket, p_action: 'read' };
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return { status: 403, error: 'Richiesta non autorizzata.' };
    let data;
    try {
      const text = await request.text();
      if (text.length > 6500) throw new Error();
      data = JSON.parse(text);
      if (!['approve', 'reschedule'].includes(data?.action) || !Number.isSafeInteger(data.slotId) || data.slotId < 1
        || typeof data.reason !== 'string' || !data.reason.trim() || Array.from(data.reason.trim()).length > 500
        || typeof data.requestId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.requestId)
        || (data.action === 'approve' ? data.revision !== null : !Number.isSafeInteger(data.revision) || data.revision < 1)) throw new Error();
    } catch {
      return { status: 400, error: 'Controlla la finestra e il motivo della decisione.' };
    }
    Object.assign(params, { p_action: data.action, p_slot: data.slotId, p_reason: data.reason,
      p_request: data.requestId, p_revision: data.revision });
  }
  return call(project, authorization, 'fossano_pianificazione', params);
}

function collaudo(project, authorization, replay) {
  return call(project, authorization, replay === 'cl06-vento' ? 'fossano_collaudo_cl06_vento' : 'fossano_collaudo_cl06', {});
}

async function consegne(project, request, url, current, scope = 'pilota') {
  if (!['GET', 'POST'].includes(request.method)) return { status: 405, error: 'Metodo non disponibile.' };
  const params = { p_at: current.at, p_cases: current.cases, p_scope: scope };
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return { status: 403, error: 'Richiesta non autorizzata.' };
    try {
      const raw = await request.text();
      if (raw.length > 8500) throw new Error();
      const data = JSON.parse(raw);
      if (data?.action === 'record' && typeof data.note === 'string' && data.note.trim()
        && Array.from(data.note.trim()).length <= 1200 && typeof data.requestId === 'string'
        && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.requestId)) {
        Object.assign(params, { p_action: 'record', p_note: data.note.trim(), p_request: data.requestId });
      } else if (data?.action === 'ack' && Number.isSafeInteger(data.entry) && data.entry > 0) {
        Object.assign(params, { p_action: 'ack', p_entry: data.entry });
      } else throw new Error();
    } catch {
      return { status: 400, error: 'Controlla la nota di turno o la consegna selezionata.' };
    }
  }
  const result = await call(project, request.headers.get('Authorization') || '', 'fossano_consegne', params);
  return result.status === 503 ? { status: 503, error: 'Passaggio di consegne temporaneamente non disponibile.' } : result;
}

async function banco(project, request, url) {
  if (!['GET', 'POST'].includes(request.method)) return { status: 405, error: 'Metodo non disponibile.' };
  const positive = (key) => {
    const value = url.searchParams.get(key);
    if (value === null) return null;
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error();
    return Number(value);
  };
  let params;
  if (request.method === 'GET') {
    try {
      const trial = positive('prova');
      params = { p_action: trial === null ? 'list' : 'read', p_trial: trial, p_before: positive('prima') };
    } catch {
      return { status: 400, error: 'Identificativo della prova non valido.' };
    }
  } else {
    if (request.headers.get('Origin') !== url.origin) return { status: 403, error: 'Richiesta non autorizzata.' };
    try {
      const raw = await request.text();
      if (raw.length > 1500) throw new Error();
      const data = JSON.parse(raw);
      const { version, rateCents, requestId } = data;
      if (typeof version !== 'string' || !/^[0-9a-f]{64}$/.test(version)
        || typeof requestId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId)
        || (rateCents !== null && (!Number.isSafeInteger(rateCents) || rateCents < 0 || rateCents > 999999))) throw new Error();
      params = { p_action: 'save', p_version: version, p_rate: rateCents, p_request: requestId };
    } catch {
      return { status: 400, error: 'Controlla il costo orario e la versione della prova.' };
    }
  }
  const result = await call(project, request.headers.get('Authorization') || '', 'fossano_banco_prove', params);
  return result.status === 503 ? { status: 503, error: 'Banco di prova temporaneamente non disponibile.' } : result;
}

module.exports = { stati, statiDi, operazione, agenda, pianificazione, collaudo, consegne, banco };
