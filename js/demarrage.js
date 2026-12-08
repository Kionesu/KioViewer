'use strict';

// Lancement du site

function startClock() {
    const el = $('[data-clock]');
    const fmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const tickClock = () => { el.textContent = fmt.format(new Date()); };
    tickClock();
    setInterval(tickClock, 15000);
}
window.addEventListener('hashchange', () => {
    if (exporter.running) return;
    route();
});

$('[data-setup-next]').addEventListener('click', (e) => {
    if (e.currentTarget.getAttribute('aria-disabled') === 'true') e.preventDefault();
});

(async function init() {
    startClock();
    await loadDirs();
    route();
})();
