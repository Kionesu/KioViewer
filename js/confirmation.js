'use strict';

// Page de fin, une fois le clip enregistré

function renderDone() {
    const x = state.lastExport;
    $('[data-done-details]').innerHTML = `
        <dt>Rec d'origine</dt><dd>${escapeHtml(x.rec.name)}</dd>
        <dt>Enregistré sous</dt><dd>${escapeHtml(x.where)}</dd>
        <dt>Durée</dt><dd>${formatTime(x.duration)} · ${x.pieces} morceau${x.pieces > 1 ? 'x' : ''}</dd>
        <dt>Poids</dt><dd>${formatSize(x.size)} · ${x.format}</dd>`;
    $('[data-done-name]').textContent = x.where.replace(/ \(.*\)$/, '');
    const v = $('[data-done-video]');
    if (v.src !== x.url) v.src = x.url;
    $('[data-done-again]').onclick = (e) => {
        e.preventDefault();
        state.current = x.rec;
        go('edit');
    };
}
