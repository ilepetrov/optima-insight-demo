(() => {
  const sessionKey = 'solar-oak:performance:session';
  const config = Object.freeze({
    authUrl: 'https://uabfeprwlyqossbtcfcl.supabase.co',
    publishableKey: 'sb_publishable_MtUnlI2_LOEL2zJ92ZPtXg_rUPL6EBu',
    endpoint: '/.netlify/functions/performance-turno',
    readSession() {
      try {
        const value = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
        return typeof value?.token === 'string' && value.expires > Date.now() ? value : null;
      } catch { return null; }
    },
    rememberSession(session) {
      try { sessionStorage.setItem(sessionKey, JSON.stringify(session)); } catch { /* valida per la pagina */ }
    },
    forgetSession() {
      try { sessionStorage.removeItem(sessionKey); } catch { /* storage non disponibile */ }
    },
    async authenticatedPost(path, data, session) {
      const response = await fetch(config.authUrl + path, {
        method: 'POST',
        headers: { apikey: config.publishableKey, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
        body: JSON.stringify(data), cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(14000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = response.status === 401 ? 'Sessione scaduta. Accedi di nuovo.'
          : response.status === 403 ? 'Accesso riservato agli amministratori.'
          : result.code === '23505' ? 'Esiste già un accesso per questo indirizzo o account.'
          : result.code === '22023' || response.status === 409 || response.status === 503 ? result.message || result.error
          : '';
        throw Object.assign(new Error(message || 'Servizio temporaneamente non disponibile. Riprova.'), { status: response.status });
      }
      return result;
    },
    async signInWithPassword(email, password) {
      const response = await fetch(config.authUrl + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000),
      });
      const auth = await response.json().catch(() => ({}));
      if (!response.ok || typeof auth.access_token !== 'string' || !auth.access_token) {
        throw new Error(response.status === 400 || response.status === 401
          ? 'Controlla email e password.' : 'Accesso temporaneamente non disponibile. Riprova.');
      }
      return { token: auth.access_token, expires: Date.now() + (Number(auth.expires_in) || 3600) * 1000 };
    },
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = config;
  else window.SolarOakPerformanceConfig = config;
})();
