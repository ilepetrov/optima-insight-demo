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

  const api = { position, playbackOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.SolarOakTempoFossano = api;
})();
