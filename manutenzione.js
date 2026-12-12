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
  const numero = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });
  const giorno = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const zone = { moduli: 'Moduli', sotto_moduli: 'Sotto i pannelli', viabilita: 'Viabilità interna', perimetro: 'Perimetro' };
  const motivo = {
    altezza_vegetazione: 'Vegetazione oltre la soglia prevista per la zona.',
    ombra_da_vegetazione: 'Ombra da vegetazione segnalata dalla camera.',
    ostruzione_segnalata: 'Vegetazione a ingombro della zona di rispetto.',
    scostamento_angolare: 'Scostamento oltre la tolleranza del punto di controllo.',
  };
  // un valore che manca si legge «non misurato», mai 0
  const misura = (valore, unita) => typeof valore === 'number' ? numero.format(valore) + unita : 'non misurato';

  // Da dove legge la pagina: sempre Fossano, mai le vecchie RPC. Simulazione senza gettone; Cabina e Performance
  // con il gettone della sessione condivisa; Portale con il suo cookie. `giorno` e `ora` passano come arrivano.
  function indirizzo(origine, prova, parametri) {
    // in simulazione, qualunque sia la provenienza, si legge la vista simulata della Cabina, senza gettone
    const funzione = prova ? 'cabina-anno' : origine === 'portale' ? 'portale-cliente' : origine === 'performance' ? 'performance-turno' : 'cabina-anno';
    const dati = new URLSearchParams({ manutenzione: '1' });
    if (!prova && funzione === 'cabina-anno') dati.set('pilota', '1');
    for (const nome of ['giorno', 'ora']) if (parametri.has(nome)) dati.set(nome, parametri.get(nome));
    return { url: '/.netlify/functions/' + funzione + '?' + dati,
      accesso: prova ? 'nessuno' : origine === 'portale' ? 'cookie' : 'gettone' };
  }

  async function chiedi(url, opzioni, rete) {
    const risposta = await rete(url, { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(14000), ...opzioni });
    const dati = await risposta.json().catch(() => ({}));
    if (!risposta.ok) throw Object.assign(new Error(dati.error || 'Servizio temporaneamente non disponibile. Riprova.'), { status: risposta.status });
    return dati;
  }

  async function leggi({ url, accesso }, sessione, rete = fetch) {
    if (accesso === 'gettone' && !sessione?.token) throw Object.assign(new Error('Sessione scaduta. Accedi di nuovo.'), { status: 401 });
    return chiedi(url, { headers: accesso === 'gettone' ? { Authorization: 'Bearer ' + sessione.token } : {} }, rete);
  }

  // prendere in carico e annotare passano dal percorso che la Cabina usa già
  function gestisci(ticket, cambio, sessione, rete = fetch) {
    if (!sessione?.token) return Promise.reject(Object.assign(new Error('Sessione scaduta. Accedi di nuovo.'), { status: 401 }));
    return chiedi('/.netlify/functions/cabina-anno?gestione=1&ticket=' + encodeURIComponent(ticket), {
      method: 'POST', headers: { Authorization: 'Bearer ' + sessione.token, 'Content-Type': 'application/json' }, body: JSON.stringify(cambio),
    }, rete);
  }

  // `work` arriva solo alla Cabina e a Performance; per TRK e SFA resta vuoto finché non c'è la gestione (compito 11)
  function statoDi(voce, work, locale = false) {
    if (voce.chiuso_il) return 'Chiuso';
    if (locale || work?.[voce.id]?.claimed) return 'In carico a Solar Oak';
    if (work === null) return 'Assegnazione non disponibile';
    return work ? 'Da prendere in carico' : 'Aperto';
  }

  // una data che manca (o non si legge) si dice: mai il 1° gennaio 1970, mai un RangeError che ferma la pagina
  function dataDi(valore, formato) {
    const istante = valore ? new Date(valore) : null;
    return istante && !Number.isNaN(istante.getTime()) ? formato.format(istante) : 'non indicato';
  }
  const rigaData = (voce, formato) => `Ticket ${voce.id} · Aperto il ${dataDi(voce.aperto_il, formato)}`
    + (voce.chiuso_il ? ` · Chiuso il ${dataDi(voce.chiuso_il, formato)}` : '');

  // protezione_al null: la protezione è ancora in corso, non è un dato mancante; null in dal: non è ancora successo
  function periodo(dal, al, formato) {
    if (!dal) return 'non ancora iniziata';
    return 'dal ' + formato.format(new Date(dal)) + (al ? ' al ' + formato.format(new Date(al)) : ' · in corso');
  }
  function grandineRighe(evento, formato) {
    return [
      ['Avviso', dataDi(evento.avviso_il, formato)],
      ['Protezione dalle file', periodo(evento.protezione_dal, evento.protezione_al, formato)],
      ['Grandine', periodo(evento.grandine_dal, evento.grandine_al, formato)],
    ];
  }
  const fraseProtezione = evento => evento.protezione_dal ? 'La piattaforma Solar Oak ha messo le file in protezione all\'avviso' : '';

  // solo i quattro disegni della cartella icone; il cliente non riceve il campo
  function immagineDi(rilevazione, zona) {
    const src = rilevazione?.immagine;
    return typeof src === 'string' && /^\.\/icone\/erba-[a-z]+\.svg$/.test(src) ? { src, alt: 'Immagine simulata · ' + zona } : null;
  }

  // Le zone d'erba del giorno con l'immagine simulata, solo per i ruoli interni: il cliente non riceve il campo e
  // la pagina non lo mostra comunque. Una zona non ancora misurata dice «non misurato» e resta senza immagine.
  function zoneErba(oggi, clienti) {
    if (clienti) return [];
    return (oggi?.vegetazione?.zone ?? []).map(zona => ({ nome: zona.nome ?? 'zona non indicata', altezza: misura(zona.altezza, ' cm'),
      immagine: immagineDi(zona, zona.nome ?? 'zona non indicata') }));
  }

  // Stato e pulsanti di un ticket. `work: null` è il servizio che non risponde (lo manda il server): resta «non disponibile»,
  // senza pulsanti; senza la chiave `work` (simulazione) l'operatore parte da «da prendere in carico».
  function azioniDi(voce, quadro, puoGestire, locale = false) {
    const work = 'work' in quadro ? quadro.work : (puoGestire ? {} : undefined);
    const inCarico = voce.chiuso_il ? false : locale || Boolean(work?.[voce.id]?.claimed);
    const noto = work !== null;
    return { stato: statoDi(voce, work, locale), prendi: puoGestire && noto && !voce.chiuso_il && !inCarico, nota: puoGestire && noto && inCarico };
  }

  window.SolarOakManutenzione = { azioniDi, indirizzo, leggi, gestisci, statoDi, grandineRighe, fraseProtezione, immagineDi, zoneErba, rigaData };
  if (!document.getElementById('quadro')) return; // nella prova in Node non c'è la pagina

  const el = id => document.getElementById(id);
  const origine = ritorni.has(da) ? da : 'cabina';
  const clienti = da === 'portale';
  let sessione = project.readSession(), quadro, operatore = false, sequenza = 0, modifica = false;
  const locali = new Map(); // in simulazione le azioni restano nella pagina
  const bozze = new Map();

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
      ['inclinazione', 'Inclinazione', 'file configurate'], ['vegetazione', 'Vegetazione', 'zone configurate'],
    ]) {
      const { previsti, verificati, fuori_soglia } = data.oggi[area];
      const scostamenti = typeof fuori_soglia === 'number' ? ` · ${fuori_soglia} fuori soglia` : '';
      riga(lista, etichetta, previsti ? `${verificati} su ${previsti} ${unita}${scostamenti}` : 'Configurazione in attesa');
    }
    const erba = el('zone-erba');
    erba.replaceChildren();
    for (const zona of zoneErba(data.oggi, clienti)) {
      const voce = document.createElement('li');
      const nome = document.createElement('strong');
      const altezza = document.createElement('span');
      nome.textContent = zona.nome;
      altezza.textContent = zona.altezza;
      if (zona.immagine) {
        const immagine = document.createElement('img');
        Object.assign(immagine, zona.immagine, { width: 400, height: 240, loading: 'lazy' });
        voce.append(immagine);
      }
      voce.append(nome, altezza);
      erba.append(voce);
    }
    erba.hidden = !erba.children.length;
    el('copertura-titolo').textContent = 'Verifiche del ' + giorno.format(new Date(data.oggi.giorno));
    el('ieri').textContent = data.ieri
      ? `Giorno precedente · Inclinazione ${data.ieri.inclinazione.verificati}/${data.ieri.inclinazione.previsti} · Vegetazione ${data.ieri.vegetazione.verificati}/${data.ieri.vegetazione.previsti}`
      : 'Riepilogo del giorno precedente in attesa.';
  }

  function grandine(data) {
    const formato = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: data.fuso });
    const lista = el('grandine');
    lista.replaceChildren();
    const eventi = data.grandine ?? [];
    el('grandine-vuota').hidden = eventi.length > 0;
    for (const evento of eventi) {
      const voce = document.createElement('li');
      const dati = document.createElement('dl');
      for (const [nome, valore] of grandineRighe(evento, formato)) riga(dati, nome, valore);
      voce.append(dati);
      const frase = fraseProtezione(evento);
      if (frase) {
        const testo = document.createElement('p');
        testo.textContent = frase;
        voce.append(testo);
      }
      lista.append(voce);
    }
  }

  function ticket(focusId) {
    const lista = el('ticket');
    lista.replaceChildren();
    const chiusi = el('filtro').value === 'chiusi';
    const righe = quadro.ticket.filter(voce => Boolean(voce.chiuso_il) === chiusi);
    visualizza(el('ticket-vuoti'), righe.length ? '' : (chiusi ? 'Nessun ticket chiuso negli ultimi 30 giorni.' : 'Nessun ticket aperto per questo impianto.'));
    const ora = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: quadro.fuso });
    // si annota solo arrivando dalla Cabina, con ruolo admin o operator; in simulazione le azioni sono locali
    const puoGestire = da === 'cabina' && (simulato || ['admin', 'operator'].includes(quadro.access?.role));
    for (const voce of righe) {
      const nodo = el('modello-ticket').content.firstElementChild.cloneNode(true);
      const tag = nome => nodo.querySelector(`[data-${nome}]`);
      const sfalcio = voce.tipo === 'sfalcio';
      const preso = locali.has(voce.id);
      tag('titolo').textContent = sfalcio ? 'Richiesta di sfalcio robotizzato' : 'Verifica inclinazione';
      const zonaNome = zone[voce.zona] ?? voce.zona;
      // la zona si aggiunge solo se il punto non la dice già («Settore B · sotto i pannelli»)
      tag('punto').textContent = [voce.punto, zonaNome && !voce.punto?.toLowerCase().includes(zonaNome.toLowerCase()) ? zonaNome : null].filter(Boolean).join(' · ');
      // in simulazione l'operatore parte dallo stato «da prendere in carico»; il cliente non riceve work
      const azioni = azioniDi(voce, quadro, puoGestire, preso);
      tag('stato').textContent = azioni.stato;
      tag('stato').classList.toggle('maintenance-closed', Boolean(voce.chiuso_il));
      tag('data').textContent = rigaData(voce, ora);
      const m = voce.rilevazione;
      if (m && !clienti) {
        visualizza(tag('motivo'), motivo[m.motivo]);
        const misure = tag('misure');
        const unita = sfalcio ? ' cm' : '°';
        riga(misure, sfalcio ? 'Altezza rilevata' : 'Angolo rilevato', misura(m.valore, unita));
        if (!sfalcio) {
          riga(misure, 'Angolo di riferimento', misura(m.riferimento, unita));
          riga(misure, 'Scostamento', typeof m.valore === 'number' && typeof m.riferimento === 'number'
            ? numero.format(Math.abs(m.valore - m.riferimento)) + unita : 'non misurato');
        }
        riga(misure, sfalcio ? 'Soglia di altezza' : 'Tolleranza', misura(m.soglia, unita));
        if (m.rilevata_il) riga(misure, 'Rilevata il', ora.format(new Date(m.rilevata_il)));
        if (m.evidenza) riga(misure, 'Riferimento immagine', m.evidenza);
        misure.hidden = false;
        const immagine = immagineDi(m, zone[voce.zona] ?? voce.zona ?? 'zona non indicata');
        if (immagine) {
          Object.assign(tag('immagine'), immagine);
          tag('figura').hidden = false;
        }
      }
      visualizza(tag('esito'), clienti ? null : voce.esito);
      tag('prendi').hidden = !operatore || !azioni.prendi;
      tag('nota').hidden = !operatore || !azioni.nota;
      tag('prendi').addEventListener('click', () => azione('claim', voce, nodo));
      tag('nota').addEventListener('submit', event => {
        event.preventDefault();
        azione('note', voce, nodo, { note: tag('testo').value.trim(), next: tag('prossima').value.trim() });
      });
      lista.append(nodo);
      if (focusId === voce.id) {
        nodo.querySelector('details').open = true;
        nodo.querySelector('summary').focus();
      }
    }
  }

  function accesso(testo = '') {
    sequenza++;
    sessione = quadro = null;
    // un gettone scaduto non va riproposto al prossimo caricamento; il 401 del Portale riguarda il suo cookie,
    // non la sessione del personale che Cabina e Performance usano nella stessa scheda: quella resta
    if (indirizzo(origine, simulato, query).accesso === 'gettone') project.forgetSession();
    el('ticket').replaceChildren();
    el('strumenti').hidden = el('esci').hidden = el('quadro').hidden = true;
    // il Portale entra dal suo cookie: l'accesso con password di qui non lo rinnoverebbe
    el('accesso').hidden = clienti;
    stato(testo);
  }

  async function carica(puntoDaAprire) {
    const corsa = ++sequenza;
    el('quadro').hidden = true;
    stato('Caricamento delle verifiche…');
    try {
      const dati = await leggi(indirizzo(origine, simulato, query), sessione);
      if (corsa !== sequenza) return;
      quadro = dati;
      operatore = da === 'cabina' && (simulato || ['admin', 'operator'].includes(dati.access?.role));
      if (!quadro.configurato) {
        stato('Il piano di inclinazione e sfalcio è in attesa di configurazione per questo impianto.');
        return;
      }
      copertura(quadro);
      grandine(quadro);
      el('quadro').hidden = false;
      stato('');
      ticket(puntoDaAprire);
    } catch (errore) {
      if (corsa !== sequenza) return;
      if (errore.status === 401) accesso('Sessione scaduta. Accedi di nuovo.');
      else if (errore.status === 403) stato('L’account non è abilitato alla manutenzione.');
      else stato('Verifiche temporaneamente indisponibili. Usa Aggiorna per riprovare.');
    }
  }

  async function azione(tipo, voce, nodo, dati) {
    if (modifica) return;
    const controlli = [...el('ticket').querySelectorAll('button'), el('parco'), el('aggiorna'), el('filtro'), el('esci')];
    const errore = nodo.querySelector('[data-errore]');
    const avviso = nodo.querySelector('[data-avviso]');
    visualizza(errore, '');
    visualizza(avviso, '');
    if (tipo === 'note' && (!dati.note || !dati.next)) {
      visualizza(errore, 'Scrivi la nota e la prossima azione.');
      return;
    }
    // stesso testo, stesso requestId: se la risposta si perde, riprovare non scrive due volte
    let cambio = { action: tipo };
    if (tipo === 'note') {
      const bozza = bozze.get(voce.id);
      cambio = bozza?.note === dati.note && bozza.next === dati.next ? bozza : { action: 'note', ...dati, requestId: crypto.randomUUID() };
      bozze.set(voce.id, cambio);
    }
    modifica = true;
    controlli.forEach(c => { c.disabled = true; });
    try {
      if (simulato) {
        if (tipo === 'claim') locali.set(voce.id, true);
      } else {
        await gestisci(voce.id, cambio, sessione);
      }
      if (tipo === 'note') bozze.delete(voce.id);
      if (simulato) ticket(voce.id);
      else await carica(voce.id);
      // il ticket è stato ridisegnato: l'avviso va sul nodo nuovo
      const nuovo = [...el('ticket').querySelectorAll('li')].find(li => li.textContent.includes('Ticket ' + voce.id + ' ·'));
      if (nuovo) visualizza(nuovo.querySelector('[data-avviso]'), (tipo === 'claim' ? 'Ticket preso in carico.' : 'Nota registrata.') + (simulato ? ' Vale solo in questa anteprima.' : ''));
    } catch (e) {
      if (e.status === 401) accesso('Sessione scaduta. Accedi di nuovo.');
      else visualizza(errore, e.message || 'Azione non registrata. Riprova.');
    } finally {
      modifica = false;
      controlli.forEach(c => { c.disabled = false; });
    }
  }

  function impianti() {
    // Fossano è l'unico impianto: la pagina non legge più un elenco dal database
    el('parco').replaceChildren(new Option('Fossano (CN)', 'fossano'));
    el('strumenti').hidden = false;
    return carica();
  }

  el('form-accesso').addEventListener('submit', async event => {
    event.preventDefault();
    el('entra').disabled = true;
    stato('Verifica dell’accesso…');
    try {
      sessione = await project.signInWithPassword(el('email').value, el('password').value);
      project.rememberSession(sessione);
      el('accesso').hidden = true;
      el('esci').hidden = false;
      await impianti();
    } catch (errore) {
      accesso(errore.message);
    } finally {
      el('password').value = '';
      el('entra').disabled = false;
    }
  });
  el('esci').addEventListener('click', () => accesso());
  el('parco').addEventListener('change', () => { el('filtro').value = 'aperti'; carica(); });
  el('aggiorna').addEventListener('click', () => carica());
  el('filtro').addEventListener('change', () => ticket());

  if (simulato) el('simulato').textContent += ' Le azioni valgono solo in questa anteprima.';
  if (simulato || clienti || sessione) {
    if (sessione && !simulato && !clienti) el('esci').hidden = false;
    impianti();
  } else accesso();
})();
