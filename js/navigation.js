'use strict';

// Passage d'une page à l'autre (#/accueil, #/setup...)

const views = ['home', 'setup', 'library', 'edit', 'done', 'legal'];

function route() {
    let view = location.hash.replace(/^#\/?/, '') || 'home';
    if (!views.includes(view)) view = 'home';
    if (view === 'edit' && !state.current) view = 'library';
    if (view === 'done' && !state.lastExport) view = 'library';
    if (view === 'library' && !state.dirs.length) view = 'setup';

    if (view !== 'edit') editor.leave();
    document.body.dataset.view = view;
    backdrop.setView(view);
    window.scrollTo(0, 0);

    $$('.journey [data-step]').forEach((el) => {
        const current = el.dataset.step === view || (view === 'done' && el.dataset.step === 'edit');
        if (current) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
    });

    if (view === 'home') renderHome();
    if (view === 'setup') renderSetup();
    if (view === 'library') openLibrary();
    if (view === 'edit') editor.enter();
    if (view === 'done') renderDone();
}

function go(view) {
    if (location.hash === '#/' + view) route(); else location.hash = '#/' + view;
}
