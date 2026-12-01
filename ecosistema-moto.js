(() => {
  const scene = document.getElementById('scena');
  const button = document.getElementById('motion-button');
  const label = document.getElementById('motion-label');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // La pausa ferma solo il moto continuo: l’entrata dura meno di due secondi e finisce da sola.
  let paused = false;
  function sync() {
    scene.toggleAttribute('data-paused', paused || document.hidden);
    button.hidden = reduced.matches;
    button.setAttribute('aria-pressed', String(paused));
    label.textContent = paused ? 'Riprendi animazione' : 'Pausa animazione';
  }

  button.addEventListener('click', () => {
    paused = !paused;
    sync();
  });
  reduced.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      scene.toggleAttribute('data-offscreen', !entry.isIntersecting);
    }, { threshold: 0.05 }).observe(scene);
  }
  sync();
})();
