'use strict';

// Page d'accueil

function renderHome() {
    const ready = state.dirs.length > 0;
    $('[data-home-library]').hidden = !ready;
    $('[data-home-cta]').textContent = ready ? 'Modifier mes dossiers' : 'Commencer';
}
