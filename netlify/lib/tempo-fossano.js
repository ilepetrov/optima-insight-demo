(() => {
  function playbackOf(params) {
    const id = params.get('collaudo');
    return id === 'cl06' || id === 'cl06-vento' ? id : null;
  }

  function position({ start, end, epoch, speed, replay }, now) {
    if (!replay) return Math.max(start, Math.min(end, start + (now - epoch) * speed));
    const elapsed = Math.max(0, now - replay.anchor) % replay.period;
    return Math.min(replay.until, replay.from + elapsed * speed);
  }

  const rome = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  // Inizio del primo quarto d'ora del giorno la cui ora di Roma e' >= ora ('HH:MM'); day.end se non ce n'e'.
  function quarterAt(day, quarter, ora) {
    for (let at = day.start; at < day.end; at += quarter) if (rome.format(at) >= ora) return at;
    return day.end;
  }

  const api = { position, playbackOf, quarterAt };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.SolarOakTempoFossano = api;
})();
