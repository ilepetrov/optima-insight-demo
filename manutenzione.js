(() => {
  const project = window.SolarOakPerformanceConfig;
  const query = new URLSearchParams(location.search);
  const simulato = location.protocol === 'file:' || query.get('modalita') === 'simulazione';
  const da = query.get('da');
  const ritorni = new Map([
    ['cabina', ['Cabina di Regia', './cabina_di_regia.html' + (simulato ? '?modalita=simulazione' : '')]],
    ['performance', ['Performance', './performance.html']],
    ['portale', ['Portale Cliente', './portale-cliente.html']],
  ]);
  const el = id => document.getElementById(id);
  const numero = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });
  const giorno = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const zone = { moduli: 'Moduli', sotto_moduli: 'Sotto i pannelli', viabilita: 'Viabilità interna', perimetro: 'Perimetro' };
  const motivo = {
    altezza_vegetazione: 'Vegetazione oltre la soglia prevista per la zona.',
    ombra_da_vegetazione: 'Ombra da vegetazione segnalata dalla camera.',
    ostruzione_segnalata: 'Vegetazione a ingombro della zona di rispetto.',
    scostamento_angolare: 'Scostamento oltre la tolleranza del punto di controllo.',
  };
  let sessione, quadro, operatore = simulato && da !== 'portale' && da !== 'performance', sequenza = 0, modifica = false;

  if (ritorni.has(da)) {
    const [label, href] = ritorni.get(da);
    el('provenienza').textContent = label;
    el('ritorno').href = href;
  }

  function stato(testo) { el('stato').textContent = testo; }
  function visualizza(node, value) { node.textContent = value ?? ''; node.hidden = !value; }

  function riga(lista, nome, valore) {
    const elemento = document.createElement('div');
    const etichetta = document.createElement('dt');
    const dato = document.createElement('dd');
    etichetta.textContent = nome;
    dato.textContent = valore;
    elemento.append(etichetta, dato);
    lista.append(elemento);
  }

  function copertura(data) {
    const lista = el('copertura');
    lista.replaceChildren();
    for (const [area, etichetta, unita] of [
      ['inclinazione', 'Inclinazione', 'punti configurati'], ['vegetazione', 'Vegetazione', 'zone configurate'],
    ]) {
      const { previsti, verificati, fuori_soglia } = data.oggi[area];
      const scostamenti = fuori_soglia > 0 ? ` · ${fuori_soglia} fuori soglia` : '';
      riga(lista, etichetta, previsti ? `${verificati} su ${previsti} ${unita}${scostamenti}` : 'Configurazione in attesa');
    }
    el('copertura-titolo').textContent = 'Verifiche del ' + giorno.format(new Date(data.oggi.giorno));
    el('ieri').textContent = data.ieri
      ? `Giorno precedente · Inclinazione ${data.ieri.inclinazione.verificati}/${data.ieri.inclinazione.previsti} · Vegetazione ${data.ieri.vegetazione.verificati}/${data.ieri.vegetazione.previsti}`
      : 'Riepilogo del giorno precedente in attesa.';
  }

  function ticket(focusId) {
    const lista = el('ticket');
    lista.replaceChildren();
    const chiusi = el('filtro').value === 'chiusi';
    const righe = quadro.ticket.filter(voce => Boolean(voce.chiuso_il) === chiusi);
    visualizza(el('ticket-vuoti'), righe.length ? '' : (chiusi ? 'Nessun ticket chiuso negli ultimi 30 giorni.' : 'Nessun ticket aperto per questo impianto.'));
    const ora = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: quadro.fuso });
    for (const voce of righe) {
      const nodo = el('modello-ticket').content.firstElementChild.cloneNode(true);
      const tag = nome => nodo.querySelector(`[data-${nome}]`);
      const sfalcio = voce.tipo === 'sfalcio';
      tag('titolo').textContent = sfalcio ? 'Richiesta di sfalcio robotizzato' : 'Verifica inclinazione';
      tag('punto').textContent = `${voce.punto} · ${zone[voce.zona]}`;
      tag('stato').textContent = voce.chiuso_il ? 'Chiuso' : voce.preso_il ? 'In carico a Solar Oak' : 'Da prendere in carico';
      tag('stato').classList.toggle('maintenance-closed', Boolean(voce.chiuso_il));
      tag('data').textContent = `Ticket ${voce.id} · Aperto il ${ora.format(new Date(voce.aperto_il))}`
        + (voce.chiuso_il ? ` · Chiuso il ${ora.format(new Date(voce.chiuso_il))}` : '');
      const m = voce.rilevazione;
      if (m && da !== 'portale') {
        visualizza(tag('motivo'), motivo[m.motivo]);
        const misure = tag('misure');
        const unita = sfalcio ? ' cm' : '°';
        if (typeof m.valore === 'number') riga(misure, sfalcio ? 'Altezza rilevata' : 'Angolo rilevato', numero.format(m.valore) + unita);
        if (typeof m.riferimento === 'number') riga(misure, 'Angolo di riferimento', numero.format(m.riferimento) + unita);
        if (typeof m.valore === 'number' && typeof m.riferimento === 'number') {
          riga(misure, 'Scostamento', numero.format(Math.abs(m.valore - m.riferimento)) + unita);
        }
        riga(misure, sfalcio ? 'Soglia di altezza' : 'Tolleranza', numero.format(m.soglia) + unita);
        riga(misure, 'Rilevata il', ora.format(new Date(m.rilevata_il)));
        if (m.evidenza) riga(misure, 'Riferimento immagine', m.evidenza);
        misure.hidden = false;
      }
      visualizza(tag('esito'), da === 'portale' ? null : voce.esito);
      tag('prendi').hidden = !operatore || Boolean(voce.preso_il || voce.chiuso_il);
      tag('chiudi').hidden = !operatore || !voce.preso_il || Boolean(voce.chiuso_il);
      tag('prendi').addEventListener('click', () => azione('prendi', voce, nodo));
      tag('chiudi').addEventListener('submit', event => {
        event.preventDefault();
        azione('chiudi', voce, nodo, tag('chiudi').querySelector('textarea').value.trim());
      });
      lista.append(nodo);
      if (focusId === voce.id) {
        nodo.querySelector('details').open = true;
        nodo.querySelector('summary').focus();
      }
    }
  }

  async function rpc(nome, dati) { return project.authenticatedPost('/rest/v1/rpc/' + nome, dati, sessione); }

  function accesso(testo = '') {
    sequenza++;
    sessione = quadro = null;
    el('ticket').replaceChildren();
    el('strumenti').hidden = el('esci').hidden = el('quadro').hidden = true;
    el('accesso').hidden = false;
    stato(testo);
  }

  async function carica(puntoDaAprire) {
    const corsa = ++sequenza;
    const sito = el('parco').value;
    if (!simulato) {
      el('quadro').hidden = true;
      stato('Caricamento delle verifiche…');
    }
    try {
      const dati = simulato ? demo : await rpc('manutenzione_quadro', { p_site: sito });
      if (corsa !== sequenza) return;
      quadro = dati;
      if (!quadro.configurato) {
        stato('Il piano di inclinazione e sfalcio è in attesa di configurazione per questo impianto.');
        return;
      }
      copertura(quadro);
      el('quadro').hidden = false;
      stato('');
      ticket(puntoDaAprire);
    } catch (errore) {
      if (corsa !== sequenza) return;
      if (errore.status === 401) accesso('Sessione scaduta. Accedi di nuovo.');
      else stato('Verifiche temporaneamente indisponibili. Usa Aggiorna per riprovare.');
    }
  }

  async function azione(tipo, voce, nodo, esito) {
    if (modifica) return;
    const controlli = [...el('ticket').querySelectorAll('button'), el('parco'), el('aggiorna'), el('filtro'), el('esci')];
    const errore = nodo.querySelector('[data-errore]');
    visualizza(errore, '');
    if (tipo === 'chiudi' && !esito) {
      visualizza(errore, 'Scrivi l’esito prima di chiudere il ticket.');
      return;
    }
    modifica = true;
    controlli.forEach(c => { c.disabled = true; });
    try {
      if (simulato) {
        const ora = new Date().toISOString();
        if (tipo === 'prendi') voce.preso_il = ora;
        else Object.assign(voce, { chiuso_il: ora, esito });
      } else {
        await rpc('manutenzione_ticket', { p_site: el('parco').value, p_ticket: voce.id, p_azione: tipo, p_esito: esito ?? null });
      }
      if (tipo === 'chiudi') el('filtro').value = 'chiusi';
      await carica(voce.id);
    } catch (e) {
      if (e.status === 401) accesso('Sessione scaduta. Accedi di nuovo.');
      else visualizza(errore, 'Azione non registrata. Riprova.');
    } finally {
      modifica = false;
      controlli.forEach(c => { c.disabled = false; });
    }
  }

  function impianti(siti) {
    el('parco').replaceChildren(...siti.map(s => new Option(s.nome, s.id)));
    const richiesto = query.get('site');
    if (siti.some(s => s.id === richiesto)) el('parco').value = richiesto;
    el('strumenti').hidden = !siti.length;
    if (siti.length) return carica();
    stato('Nessun impianto abilitato alla manutenzione per questo account.');
  }

  el('form-accesso').addEventListener('submit', async event => {
    event.preventDefault();
    el('entra').disabled = true;
    stato('Verifica dell’accesso…');
    try {
      sessione = await project.signInWithPassword(el('email').value, el('password').value);
      const dati = await rpc('manutenzione_quadro', { p_site: null });
      operatore = dati.operatore && da !== 'portale' && da !== 'performance';
      el('accesso').hidden = true;
      el('esci').hidden = false;
      await impianti(dati.siti);
    } catch (errore) {
      accesso(errore.status === 403 ? 'L’account non è abilitato alla manutenzione.' : errore.message);
    } finally {
      el('password').value = '';
      el('entra').disabled = false;
    }
  });
  el('esci').addEventListener('click', () => accesso());
  el('parco').addEventListener('change', () => { el('filtro').value = 'aperti'; carica(); });
  el('aggiorna').addEventListener('click', () => carica());
  el('filtro').addEventListener('change', () => ticket());

  const demo = {
    configurato: true, fuso: 'Europe/Rome',
    oggi: { giorno: '2026-12-07', inclinazione: { previsti: 24, verificati: 21, fuori_soglia: 1 }, vegetazione: { previsti: 6, verificati: 5, fuori_soglia: 1 } },
    ieri: { inclinazione: { previsti: 24, verificati: 23 }, vegetazione: { previsti: 6, verificati: 6 } },
    ticket: [
      { id: 'DEMO-1', tipo: 'inclinazione', punto: 'Tracker T-14', zona: 'moduli', aperto_il: '2026-12-07T08:18:00+01:00',
        rilevazione: { motivo: 'scostamento_angolare', rilevata_il: '2026-12-07T08:18:00+01:00', valore: -14.2, riferimento: -21.6, soglia: 3 } },
      { id: 'DEMO-2', tipo: 'sfalcio', punto: 'Settore B · corsia est', zona: 'sotto_moduli', aperto_il: '2026-12-07T09:05:00+01:00',
        rilevazione: { motivo: 'altezza_vegetazione', rilevata_il: '2026-12-07T09:05:00+01:00', valore: 38, soglia: 25, evidenza: 'DEMO-CAM-B-0127' } },
    ],
  };
  if (simulato) {
    el('simulato').hidden = false;
    impianti([{ id: 'demo', nome: 'Parco dimostrativo' }]);
  } else accesso();
})();
