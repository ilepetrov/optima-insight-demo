const roles = {
  cabina: new Set(['admin', 'operator']),
  performance: new Set(['admin', 'operator', 'analyst']),
  cliente: new Set(['admin', 'client']),
};

const unavailable = { status: 503, error: 'Verifica accesso non disponibile. Riprova.' };

async function verifiedAccess(project, authorization, site, surface) {
  if (authorization.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) {
    return { status: 401, error: 'Entra con il tuo profilo Solar OAK.' };
  }
  try {
    const response = await fetch(project.authUrl + '/rest/v1/rpc/fossano_accesso', {
      method: 'POST',
      headers: { apikey: project.publishableKey, Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_site: site }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401 || response.status === 403) {
      return { status: 401, error: 'Sessione scaduta. Entra di nuovo.' };
    }
    if (!response.ok) return unavailable;
    const access = await response.json();
    if (access?.site !== site || !roles[surface].has(access.role)) {
      return { status: 403, error: 'Il tuo account non ha accesso a questa piattaforma per Fossano.' };
    }
    return { status: 200, access };
  } catch {
    return unavailable;
  }
}

module.exports = { verifiedAccess };
