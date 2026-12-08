'use strict';

// Page Recs : liste, recherche, tri et filtres

const groupsEl = $('[data-rec-groups]');

async function openLibrary(force = false) {
    if (!state.scanned || force) {
        groupsEl.innerHTML = '<div class="empty"><span class="empty-title loading-dots">Analyse des dossiers</span></div>';
        $('[data-folder-nav]').replaceChildren();
        await ensureScanned(force);
    }
    if (document.body.dataset.view === 'library') renderLibrary();
}

function folderLabel(rec) {
    return rec.folder ? rec.folder.split('/').join(' › ') : rec.dir.name;
}

function renderLibrary() {
    renderPermissionBanner();
    renderFolderNav();
    renderRecs();
}

function renderPermissionBanner() {
    const banner = $('[data-permission-banner]');
    const locked = state.dirs.filter((d) => d.status === 'locked' || d.status === 'error');
    banner.hidden = !locked.length;
    if (!locked.length) return;
    banner.innerHTML = '<p>Pour ta sécurité, le navigateur demande de confirmer l\'accès à certains dossiers.</p>';
    locked.forEach((dir) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-line btn-small';
        btn.textContent = dir.status === 'error' ? `« ${dir.name} » introuvable` : `Autoriser « ${dir.name} »`;
        btn.disabled = dir.status === 'error';
        btn.addEventListener('click', async () => {
            if (await hasPermission(dir, true)) openLibrary(true);
            else toast('Accès refusé. Tu peux réessayer quand tu veux.');
        });
        banner.append(btn);
    });
}

function renderFolderNav() {
    const nav = $('[data-folder-nav]');
    nav.replaceChildren();

    const button = (key, label, count) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'folder-btn';
        b.setAttribute('aria-current', String(state.filter.folder === key));
        b.innerHTML = `<span class="label">${escapeHtml(label)}</span><span class="count">${count}</span>`;
        b.title = label;
        b.addEventListener('click', () => { state.filter.folder = key; renderLibrary(); });
        return b;
    };

    nav.append(button('all', 'Tous les recs', state.recs.length));

    for (const dir of state.dirs) {
        const recs = state.recs.filter((r) => r.dir === dir);
        const title = document.createElement('div');
        title.className = 'folder-root';
        title.textContent = dir.name;
        nav.append(title);

        const folders = new Map();
        recs.forEach((r) => {
            const f = folders.get(r.folderKey) || { label: r.folder ? r.folder.split('/').join(' › ') : 'Racine', count: 0 };
            f.count++;
            folders.set(r.folderKey, f);
        });
        [...folders.entries()]
            .sort((a, b) => (a[1].label === 'Racine' ? -1 : b[1].label === 'Racine' ? 1 : a[1].label.localeCompare(b[1].label, 'fr')))
            .forEach(([key, f]) => nav.append(button(key, f.label, f.count)));

        if (!recs.length) {
            const none = document.createElement('p');
            none.className = 'muted small';
            none.style.margin = '0 10px';
            none.textContent = dir.status === 'locked' ? 'Accès à confirmer' : 'Aucun .mp4 ici';
            nav.append(none);
        }
    }
}

function filteredRecs() {
    const { folder, q, sort, unopenedOnly } = state.filter;
    const needle = q.trim().toLowerCase();
    const marks = opened.read();
    let list = state.recs.filter((r) =>
        (folder === 'all' || r.folderKey === folder) &&
        (!needle || r.name.toLowerCase().includes(needle) || r.folder.toLowerCase().includes(needle)) &&
        (!unopenedOnly || !marks[r.key]));
    const sorters = {
        date: (a, b) => b.modified - a.modified,
        'date-asc': (a, b) => a.modified - b.modified,
        name: (a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }),
        size: (a, b) => b.size - a.size,
    };
    return list.sort(sorters[sort]);
}

function renderRecs() {
    groupsEl.replaceChildren();
    thumbs.reset();

    if (!state.recs.length) {
        const lockedOnly = state.dirs.every((d) => d.status === 'locked');
        groupsEl.innerHTML = `<div class="empty">
            <span class="empty-title">${lockedOnly ? 'Accès à confirmer' : 'Aucun rec trouvé'}</span>
            <p>${lockedOnly ? 'Autorise l\'accès à tes dossiers juste au-dessus.' : 'Aucun fichier .mp4 dans les dossiers choisis. Ajoute un autre dossier ?'}</p>
            <a class="btn btn-line" href="#/setup">Modifier les dossiers</a></div>`;
        return;
    }

    const list = filteredRecs();
    if (!list.length) {
        groupsEl.innerHTML = '<div class="empty"><span class="empty-title">Aucun rec ne correspond</span><p>Essaie une autre recherche ou un autre dossier.</p></div>';
        return;
    }

    const groups = new Map();
    list.forEach((r) => {
        if (!groups.has(r.folderKey)) groups.set(r.folderKey, { title: folderLabel(r), root: r.dir.name, sub: !!r.folder, recs: [] });
        groups.get(r.folderKey).recs.push(r);
    });

    const marks = opened.read();
    for (const g of groups.values()) {
        const section = document.createElement('section');
        section.className = 'rec-group';
        const where = g.sub ? `dans ${escapeHtml(g.root)}` : 'dossier racine';
        section.innerHTML = `<h3 class="rec-group-title">${escapeHtml(g.title)} <small>${where} · ${g.recs.length} rec${g.recs.length > 1 ? 's' : ''}</small></h3>`;
        const grid = document.createElement('div');
        grid.className = 'rec-grid';
        g.recs.forEach((rec, i) => {
            const card = recCard(rec, marks[rec.key]);
            card.style.setProperty('--i', Math.min(i, 14));
            grid.append(card);
        });
        section.append(grid);
        groupsEl.append(section);
    }
}

function recCard(rec, openedAt) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'rec-card';
    card.innerHTML = `
        <span class="rec-thumb">
            ${openedAt ? `<span class="rec-badge" title="Ouvert le ${formatDate(openedAt)}">Ouvert</span>` : ''}
            <span class="rec-duration"${rec.duration ? '' : ' hidden'}>${rec.duration ? formatTime(rec.duration, false) : ''}</span>
        </span>
        <span class="rec-info">
            <span class="rec-name" title="${escapeHtml(rec.name)}">${escapeHtml(rec.name.replace(/\.mp4$/i, ''))}</span>
            <span class="rec-meta">${formatDate(rec.modified)} · ${formatSize(rec.size)}</span>
        </span>`;
    card.addEventListener('click', () => openRec(rec));
    thumbs.observe(card.querySelector('.rec-thumb'), rec);
    return card;
}

function openRec(rec) {
    opened.mark(rec);
    state.current = rec;
    go('edit');
}

$('[data-search]').addEventListener('input', (e) => { state.filter.q = e.target.value; renderRecs(); });
$('[data-sort]').addEventListener('change', (e) => { state.filter.sort = e.target.value; renderRecs(); });
$('[data-unopened]').addEventListener('change', (e) => { state.filter.unopenedOnly = e.target.checked; renderRecs(); });
$('[data-rescan]').addEventListener('click', async () => {
    for (const d of state.dirs) if (d.status === 'locked') await hasPermission(d, true);
    openLibrary(true);
});
