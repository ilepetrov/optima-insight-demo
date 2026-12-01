(() => {
  const step = .25;
  const frames = [
    [0, 942], [48, 993], [83, 1040], [100, 1194], [139, 1228],
    [198, 1285], [219, 1900], [241, 2035], [260, 2060],
  ];
  const turnSeconds = frames.at(-1)[0];

  function minuteAt(seconds) {
    const time = Math.max(0, Math.min(turnSeconds, seconds));
    const index = frames.findIndex(([end]) => end > time);
    if (index < 0) return frames.at(-1)[1];
    const [a, start] = frames[index - 1], [b, end] = frames[index];
    return start + (end - start) * ((time - a) / (b - a));
  }

  function position(seconds) {
    const elapsed = Math.max(0, seconds);
    return { cycle: Math.floor(elapsed / turnSeconds), minute: minuteAt(elapsed % turnSeconds) };
  }

  function follow(trace, now = performance.timeOrigin + performance.now()) {
    const key = /^([a-z0-9]{1,10})-[1-9]\d{0,8}$/.exec(trace)?.[1];
    if (!key) return null;
    const epoch = Number.parseInt(key, 36);
    if (!Number.isSafeInteger(epoch) || epoch <= 0 || epoch > now || epoch.toString(36) !== key) return null;
    const { cycle, minute } = position((now - epoch) / 1000);
    return { turn: key + '-' + (cycle + 1), at: Math.floor(minute / step) * step };
  }

  const api = { step, minuteAt, turnSeconds, position, follow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SolarOakOrologioTurno = api;
})();
