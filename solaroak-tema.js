(() => {
  const key = 'solar-oak:' + document.currentScript.dataset.surface + ':tema';
  const selector = '[data-solaroak-theme]';
  const root = document.documentElement;
  const marker = document.querySelector('meta[name="theme-color"]');
  let theme = 'light';
  try { if (localStorage.getItem(key) === 'dark') theme = 'dark'; } catch { /* Il tema resta valido per la scheda. */ }

  function sync() {
    for (const field of document.querySelectorAll(selector)) field.value = theme;
  }
  function apply() {
    root.dataset.theme = theme;
    marker?.setAttribute('content', theme === 'dark' ? '#142126' : '#f3f6f3');
    sync();
  }
  apply();
  document.addEventListener('DOMContentLoaded', sync, { once: true });
  document.addEventListener('change', event => {
    if (!event.target.matches(selector)) return;
    theme = event.target.value === 'dark' ? 'dark' : 'light';
    try { localStorage.setItem(key, theme); } catch { /* La scelta resta attiva fino alla chiusura. */ }
    apply();
    window.dispatchEvent(new Event('solaroak-tema'));
  });
  window.SolarOakTema = { sync };
})();
