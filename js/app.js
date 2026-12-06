'use strict';

/* ==========================================================
   KioViewer — tout se passe dans le navigateur, en local.
   ========================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const supportsFS = 'showDirectoryPicker' in window;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
    dirs: [],          // { id, name, role: 'main' | 'extra', handle?, files?, status }
    recs: [],
    scanned: false,
    scanning: null,
    filter: { folder: 'all', q: '', sort: 'date', unopenedOnly: false },
    current: null,     // rec ouvert dans l'éditeur
    lastExport: null,
};

/* ----------------------------------------------------------
   Petits utilitaires d'affichage
   ---------------------------------------------------------- */

function formatTime(sec, precise = true) {
    if (!isFinite(sec)) sec = 0;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const ss = precise ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function formatSize(bytes) {
    const units = ['o', 'Ko', 'Mo', 'Go'];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
    return `${bytes.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const formatDate = (ts) => dateFmt.format(new Date(ts));

let toastTimer;
function toast(message) {
    const el = $('[data-toast]');
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3600);
}

function once(target, event) {
    return new Promise((resolve, reject) => {
        const ok = () => { target.removeEventListener('error', ko); resolve(); };
        const ko = () => { target.removeEventListener(event, ok); reject(target.error || new Error(event + ' failed')); };
        target.addEventListener(event, ok, { once: true });
        target.addEventListener('error', ko, { once: true });
    });
}

/* ----------------------------------------------------------
   Mémoire : dossiers (IndexedDB) et recs déjà ouverts (localStorage)
   ---------------------------------------------------------- */

const db = (() => {
    let opening;
    const open = () => opening || (opening = new Promise((resolve, reject) => {
        const req = indexedDB.open('kioviewer', 2);
        req.onupgradeneeded = () => {
            const conn = req.result;
            if (!conn.objectStoreNames.contains('dirs')) conn.createObjectStore('dirs', { keyPath: 'id' });
            if (!conn.objectStoreNames.contains('thumbs')) conn.createObjectStore('thumbs');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    }));
    async function run(store, mode, fn) {
        const conn = await open();
        return new Promise((resolve, reject) => {
            const tx = conn.transaction(store, mode);
            const req = fn(tx.objectStore(store));
            tx.oncomplete = () => resolve(req.result);
            tx.onerror = () => reject(tx.error);
        });
    }
    return {
        all: () => run('dirs', 'readonly', (s) => s.getAll()),
        put: (value) => run('dirs', 'readwrite', (s) => s.put(value)),
        remove: (id) => run('dirs', 'readwrite', (s) => s.delete(id)),
        getThumb: (key) => run('thumbs', 'readonly', (s) => s.get(key)),
        putThumb: (key, value) => run('thumbs', 'readwrite', (s) => s.put(value, key)),
    };
})();

const opened = {
    KEY: 'kio.opened.v1',
    read() {
        try { return JSON.parse(localStorage.getItem(this.KEY)) || {}; } catch { return {}; }
    },
    get(rec) { return this.read()[rec.key]; },
    mark(rec) {
        const all = this.read();
        all[rec.key] = Date.now();
        try { localStorage.setItem(this.KEY, JSON.stringify(all)); } catch { /* stockage plein : tant pis */ }
    },
};

async function loadDirs() {
    if (!supportsFS) return;
    try {
        const saved = await db.all();
        state.dirs = saved.map((d) => ({ ...d, status: 'unknown' }));
    } catch (err) {
        console.warn('IndexedDB indisponible', err);
    }
}

async function persistDir(dir) {
    if (!dir.handle) return;
    const { id, name, role, handle, addedAt } = dir;
    await db.put({ id, name, role, handle, addedAt });
}

/* ----------------------------------------------------------
   Navigation (une seule page, des vues)
   ---------------------------------------------------------- */

const views = ['home', 'setup', 'library', 'edit', 'done'];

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

/* ----------------------------------------------------------
   Accueil
   ---------------------------------------------------------- */

function renderHome() {
    const ready = state.dirs.length > 0;
    $('[data-home-library]').hidden = !ready;
    $('[data-home-cta]').textContent = ready ? 'Modifier mes dossiers' : 'Commencer';
}

/* ----------------------------------------------------------
   Setup : choix des dossiers
   ---------------------------------------------------------- */

const fallbackInput = $('[data-fallback-input]');

function pathRow(dir, n) {
    const count = state.scanned ? state.recs.filter((r) => r.dir === dir).length : null;
    const sub = dir.handle
        ? (count === null ? 'Mémorisé par le navigateur' : `${count} rec${count > 1 ? 's' : ''} trouvé${count > 1 ? 's' : ''}`)
        : `${dir.files.length} rec${dir.files.length > 1 ? 's' : ''} · pour cette visite`;
    const row = document.createElement('div');
    row.className = 'path-row';
    row.innerHTML = `
        <span class="path-index" aria-hidden="true">${String(n).padStart(2, "0")}</span>
        <span class="path-text">
            <span class="path-name">${escapeHtml(dir.name)}</span>
            <span class="path-sub">${sub}</span>
        </span>
        ${dir.role === 'main' ? '<button class="text-link" type="button" data-change>Changer</button>' : ''}
        <button class="text-link" type="button" data-remove aria-label="Retirer ${escapeHtml(dir.name)}">Retirer</button>`;
    row.querySelector('[data-remove]').addEventListener('click', () => removeDir(dir));
    row.querySelector('[data-change]')?.addEventListener('click', () => pickDirectory('main'));
    return row;
}

function renderSetup() {
    const mainList = $('[data-main-path]');
    const extraList = $('[data-extra-paths]');
    const main = state.dirs.find((d) => d.role === 'main');
    mainList.replaceChildren();
    extraList.replaceChildren();

    if (main) {
        mainList.append(pathRow(main, 1));
    } else {
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'path-pick';
        pick.textContent = "Choisir le dossier de mes recs";
        pick.addEventListener('click', () => pickDirectory('main'));
        mainList.append(pick);
    }

    state.dirs.filter((d) => d.role === "extra").forEach((d, i) => extraList.append(pathRow(d, i + 2)));
    $('[data-fs-note]').hidden = supportsFS;
    $('[data-setup-next]').setAttribute('aria-disabled', String(!main));
}

async function pickDirectory(role) {
    if (!supportsFS) {
        fallbackInput.dataset.role = role;
        fallbackInput.value = '';
        fallbackInput.click();
        return;
    }
    let handle;
    try {
        handle = await window.showDirectoryPicker({ id: 'kio-recs', mode: 'read' });
    } catch (err) {
        if (err.name !== 'AbortError') toast("Impossible d'ouvrir ce dossier.");
        return;
    }
    for (const d of state.dirs) {
        if (d.handle && await d.handle.isSameEntry(handle)) {
            toast('Ce dossier est déjà dans la liste.');
            return;
        }
    }
    await addDir({ id: uid(), name: handle.name, role, handle, addedAt: Date.now(), status: 'granted' });
}

fallbackInput.addEventListener('change', async () => {
    const all = [...fallbackInput.files];
    if (!all.length) return;
    const files = all.filter((f) => /\.mp4$/i.test(f.name));
    const name = (all[0].webkitRelativePath || all[0].name).split('/')[0];
    await addDir({ id: uid(), name, role: fallbackInput.dataset.role || 'main', files, addedAt: Date.now(), status: 'granted' });
});

async function addDir(dir) {
    if (dir.role === 'main') {
        const old = state.dirs.find((d) => d.role === 'main');
        if (old) await removeDir(old, true);
    }
    state.dirs.push(dir);
    try { await persistDir(dir); } catch (err) { console.warn(err); }
    state.scanned = false;
    renderSetup();
    toast(`« ${dir.name} » ajouté.`);
}

async function removeDir(dir, silent = false) {
    state.dirs = state.dirs.filter((d) => d !== dir);
    if (dir.handle) { try { await db.remove(dir.id); } catch (err) { console.warn(err); } }
    // Si le dossier principal part, le premier dossier supplémentaire prend sa place.
    if (dir.role === 'main' && !silent) {
        const next = state.dirs.find((d) => d.role === 'extra');
        if (next) { next.role = 'main'; persistDir(next).catch(console.warn); }
    }
    state.recs = state.recs.filter((r) => r.dir !== dir);
    if (state.filter.folder !== 'all' && !state.recs.some((r) => r.folderKey === state.filter.folder)) state.filter.folder = 'all';
    renderSetup();
}

$('[data-add-extra]').addEventListener('click', () => pickDirectory('extra'));

/* ----------------------------------------------------------
   Parcours des dossiers
   ---------------------------------------------------------- */

async function hasPermission(dir, ask) {
    if (!dir.handle) return true;
    const opts = { mode: 'read' };
    try {
        if (await dir.handle.queryPermission(opts) === 'granted') return true;
        if (ask && await dir.handle.requestPermission(opts) === 'granted') return true;
    } catch (err) { console.warn(err); }
    return false;
}

function makeRec(dir, relPath, file) {
    const parts = relPath.split('/');
    const name = parts.pop();
    const folder = parts.join('/');
    return {
        id: `${dir.id}:${relPath}`,
        key: `${dir.name}/${relPath}`,
        dir, relPath, name, folder,
        folderKey: `${dir.id}|${folder}`,
        file,
        size: file.size,
        modified: file.lastModified,
        duration: null,
    };
}

async function walk(handle, prefix, dir, out, depth) {
    for await (const [name, entry] of handle.entries()) {
        if (entry.kind === 'file' && /\.mp4$/i.test(name)) {
            try { out.push(makeRec(dir, prefix + name, await entry.getFile())); } catch { /* fichier verrouillé */ }
        } else if (entry.kind === 'directory' && depth < 8 && !name.startsWith('.')) {
            await walk(entry, `${prefix}${name}/`, dir, out, depth + 1);
        }
    }
}

async function scanAll() {
    const recs = [];
    for (const dir of state.dirs) {
        if (dir.handle) {
            if (!(await hasPermission(dir, false))) { dir.status = 'locked'; continue; }
            dir.status = 'granted';
            try { await walk(dir.handle, '', dir, recs, 0); } catch (err) {
                console.warn(err);
                dir.status = 'error';
            }
        } else {
            for (const file of dir.files) {
                const rel = (file.webkitRelativePath || file.name).split('/').slice(1).join('/') || file.name;
                recs.push(makeRec(dir, rel, file));
            }
        }
    }
    // On garde les durées déjà connues d'un parcours précédent.
    const known = new Map(state.recs.map((r) => [r.id, r.duration]));
    recs.forEach((r) => { if (known.get(r.id)) r.duration = known.get(r.id); });
    state.recs = recs;
    state.scanned = true;
}

function ensureScanned(force = false) {
    if (state.scanned && !force) return Promise.resolve();
    if (!state.scanning) {
        state.scanning = scanAll().finally(() => { state.scanning = null; });
    }
    return state.scanning;
}

/* ----------------------------------------------------------
   Bibliothèque
   ---------------------------------------------------------- */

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

    // Groupés par dossier, pour s'y retrouver d'un coup d'œil.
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
        g.recs.forEach((rec) => grid.append(recCard(rec, marks[rec.key])));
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
    // Un clic : bonne occasion de redemander les accès en attente.
    for (const d of state.dirs) if (d.status === 'locked') await hasPermission(d, true);
    openLibrary(true);
});

/* ----------------------------------------------------------
   Miniatures (générées à la volée, une poignée à la fois)
   ---------------------------------------------------------- */

const thumbs = (() => {
    const cache = new Map();          // en mémoire pour la visite
    const targets = new WeakMap();    // élément miniature -> rec
    let queue = [];
    let busy = 0;
    const MAX_PARALLEL = 3;

    const io = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
            if (!e.isIntersecting) return;
            io.unobserve(e.target);
            queue.push(e.target);
        });
        pump();
    }, { rootMargin: '400px' });

    // Clé stable : même fichier, même taille, même date = même miniature.
    const keyOf = (rec) => `${rec.key}|${rec.size}|${rec.modified}`;

    // Attend qu'une image soit réellement décodée après un saut dans la vidéo.
    function frameReady(v) {
        return new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(finish);
            if (v.readyState >= 2) setTimeout(finish, 120);
            else v.addEventListener('loadeddata', () => setTimeout(finish, 60), { once: true });
            setTimeout(finish, 1500);
        });
    }

    function seekTo(v, t) {
        return new Promise((resolve, reject) => {
            const ok = () => { v.removeEventListener('error', ko); resolve(); };
            const ko = () => { v.removeEventListener('seeked', ok); reject(v.error); };
            v.addEventListener('seeked', ok, { once: true });
            v.addEventListener('error', ko, { once: true });
            v.currentTime = t;
        });
    }

    // Luminosité moyenne de l'image (0 à 255), pour éviter les miniatures noires.
    function brightness(ctx, w, h) {
        const data = ctx.getImageData(0, 0, w, h).data;
        let sum = 0;
        let n = 0;
        for (let i = 0; i < data.length; i += 4 * 16) {
            sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
            n++;
        }
        return n ? sum / n : 0;
    }

    // Capture une image de la vidéo. `times(duration)` donne les instants à essayer, dans l'ordre :
    // si l'image est presque noire, on essaie l'instant suivant.
    async function grab(file, times, width = 360) {
        const v = document.createElement('video');
        const url = URL.createObjectURL(file);
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        try {
            v.src = url;
            await Promise.race([
                once(v, 'loadedmetadata'),
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 15000)),
            ]);
            const c = document.createElement('canvas');
            c.width = width;
            c.height = Math.round(width * (v.videoHeight / v.videoWidth)) || Math.round(width * 9 / 16);
            const ctx = c.getContext('2d', { willReadFrequently: true });
            const candidates = times(v.duration).map((t) => clamp(t, 0, Math.max(0, v.duration - 0.1)));
            let best = null;
            for (const t of candidates) {
                await seekTo(v, t);
                await frameReady(v);
                ctx.drawImage(v, 0, 0, c.width, c.height);
                const light = brightness(ctx, c.width, c.height);
                if (!best || light > best.light) best = { light, src: c.toDataURL('image/jpeg', 0.74) };
                if (light > 18) break;
            }
            return { src: best.src, duration: v.duration };
        } finally {
            v.removeAttribute('src');
            v.load();
            URL.revokeObjectURL(url);
        }
    }

    function apply(el, rec, result) {
        rec.duration = result.duration;
        let img = el.querySelector('img');
        if (!img) {
            img = document.createElement('img');
            img.alt = '';
            el.prepend(img);
        }
        img.src = result.src;
        const d = el.querySelector('.rec-duration');
        d.textContent = formatTime(result.duration, false);
        d.hidden = false;
    }

    async function load(rec) {
        const key = keyOf(rec);
        if (cache.has(key)) return cache.get(key);
        try {
            const saved = await db.getThumb(key);
            if (saved) { cache.set(key, saved); return saved; }
        } catch { /* pas de stockage : on recalcule */ }
        const result = await grab(rec.file, (d) => [Math.min(Math.max(2, d * 0.1), 30), d * 0.3, d * 0.5, d * 0.75]);
        cache.set(key, result);
        db.putThumb(key, result).catch(() => {});
        return result;
    }

    function pump() {
        while (busy < MAX_PARALLEL && queue.length) {
            const el = queue.shift();
            const rec = targets.get(el);
            if (!rec || !el.isConnected) continue;
            busy++;
            load(rec)
                .then((r) => { if (el.isConnected) apply(el, rec, r); })
                .catch(() => { /* miniature impossible : on garde le fond neutre */ })
                .finally(() => { busy--; pump(); });
        }
    }

    return {
        observe(el, rec) {
            targets.set(el, rec);
            const hit = cache.get(keyOf(rec));
            if (hit) apply(el, rec, hit); // la carte n'est pas encore dans la page : on applique quand même
            else io.observe(el);
        },
        reset() { queue = []; io.disconnect(); },
        grab,
    };
})();

/* ----------------------------------------------------------
   Éditeur : cuts + zoom
   ---------------------------------------------------------- */

const editor = (() => {
    const video = $('[data-video]');
    const stage = $('[data-stage]');
    const timeline = $('[data-timeline]');
    const piecesEl = $('[data-pieces]');
    const playhead = $('[data-playhead]');
    const playBtn = $('[data-play]');
    const zoomInput = $('[data-zoom]');
    const previewToggle = $('[data-preview-mode]');

    let rec = null;
    let url = null;
    let duration = 0;
    let pieces = [];
    let selected = 0;
    let history = [];
    let raf = 0;
    let filmToken = 0;
    let filmComplete = false;

    const MIN_PIECE = 0.1;

    const snapshot = () => JSON.stringify(pieces);
    function commit() {
        history.push(snapshot());
        if (history.length > 100) history.shift();
    }
    function undo() {
        if (!history.length) return toast('Rien à annuler.');
        pieces = JSON.parse(history.pop());
        selected = clamp(selected, 0, pieces.length - 1);
        render();
    }

    const pieceAt = (t) => {
        const i = pieces.findIndex((p) => t >= p.start && t < p.end);
        return i === -1 ? pieces.length - 1 : i;
    };

    function cropFor(p, W, H) {
        const z = p.zoom || 1;
        const sw = W / z;
        const sh = H / z;
        return {
            sx: clamp(p.fx * W - sw / 2, 0, W - sw),
            sy: clamp(p.fy * H - sh / 2, 0, H - sh),
            sw, sh,
        };
    }

    function enter() {
        if (rec === state.current && url) {
            render();
            if (!filmComplete && duration) buildFilmstrip();
            return;
        }
        load(state.current);
    }

    function load(next) {
        cleanup();
        rec = next;
        url = URL.createObjectURL(rec.file);
        pieces = [];
        history = [];
        selected = 0;
        duration = 0;
        piecesEl.replaceChildren();
        $('[data-edit-name]').textContent = rec.name.replace(/\.mp4$/i, '');
        $('[data-edit-name]').title = rec.name;
        $('[data-edit-meta]').textContent = `${folderLabel(rec)} · ${formatDate(rec.modified)} · ${formatSize(rec.size)}`;
        $('[data-filmstrip]').replaceChildren();
        video.src = url;
    }

    video.addEventListener('loadedmetadata', () => {
        if (!rec || !url) return;
        duration = video.duration;
        rec.duration = duration;
        const ratio = video.videoWidth / video.videoHeight || 16 / 9;
        // Le cadre épouse exactement la vidéo : le zoom affiché = le zoom exporté.
        stage.style.aspectRatio = String(ratio);
        stage.style.width = `min(100%, calc(58vh * ${ratio}))`;
        pieces = [{ start: 0, end: duration, keep: true, zoom: 1, fx: 0.5, fy: 0.5 }];
        render();
        buildFilmstrip();
    });
    video.addEventListener('error', () => {
        if (url && video.getAttribute('src')) toast('Ce fichier ne peut pas être lu par le navigateur.');
    });

    function cleanup() {
        cancelAnimationFrame(raf);
        video.pause();
        filmToken++;
        if (url) {
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(url);
            url = null;
        }
    }

    function leave() {
        if (!video.paused) video.pause();
        // On libère la place pour les miniatures de la bibliothèque.
        if (!filmComplete) filmToken++;
    }

    async function buildFilmstrip() {
        const token = ++filmToken;
        const strip = $('[data-filmstrip]');
        filmComplete = false;
        strip.replaceChildren();
        const count = clamp(Math.round(timeline.clientWidth / 110), 6, 16);
        for (let i = 0; i < count; i++) {
            if (token !== filmToken) return;
            try {
                const { src } = await thumbs.grab(rec.file, (d) => [(d * (i + 0.5)) / count], 200);
                if (token !== filmToken) return;
                const img = document.createElement('img');
                img.src = src;
                img.alt = '';
                strip.append(img);
            } catch { return; }
        }
        filmComplete = true;
    }

    /* --- Rendu --- */

    function render() {
        if (!duration) return;
        piecesEl.replaceChildren();
        pieces.forEach((p, i) => {
            const el = document.createElement('div');
            el.className = 'piece';
            el.classList.toggle('is-removed', !p.keep);
            el.classList.toggle('is-selected', i === selected);
            el.classList.toggle('is-zoomed', p.keep && p.zoom > 1.001);
            el.dataset.zoom = `${p.zoom.toFixed(1)}×`;
            el.style.left = `${(p.start / duration) * 100}%`;
            el.style.width = `${((p.end - p.start) / duration) * 100}%`;
            piecesEl.append(el);
        });

        const p = pieces[selected];
        $('[data-piece-info]').textContent = `${formatTime(p.start)} → ${formatTime(p.end)} · ${formatTime(p.end - p.start)} · ${p.keep ? 'gardé' : 'retiré'}`;
        $('[data-toggle-piece]').textContent = p.keep ? 'Retirer ce morceau' : 'Garder ce morceau';
        zoomInput.value = p.zoom;
        zoomInput.disabled = !p.keep;
        $('[data-zoom-value]').textContent = `${p.zoom.toFixed(1)}×`;
        $('[data-zoom-hint]').hidden = !(p.keep && p.zoom > 1.001);
        stage.classList.toggle('is-zoomable', p.keep && p.zoom > 1.001);

        $('[data-sum-orig]').textContent = formatTime(duration);
        $('[data-sum-final]').textContent = formatTime(finalDuration());
        $('[data-duration]').textContent = formatTime(duration);
        $('[data-save]').disabled = finalDuration() < MIN_PIECE;
        tick();
    }

    function finalDuration() {
        return pieces.filter((p) => p.keep).reduce((s, p) => s + (p.end - p.start), 0);
    }

    function applyZoomView(p) {
        if (!p || !p.keep || p.zoom <= 1.001) { video.style.transform = ''; return; }
        const { sx, sy } = cropFor(p, 1, 1);
        video.style.transform = `scale(${p.zoom}) translate(${-sx * 100}%, ${-sy * 100}%)`;
    }

    // Boucle d'affichage : tête de lecture, zoom en direct, et saut des morceaux retirés.
    // Elle ne tourne en continu que pendant la lecture.
    function tick() {
        cancelAnimationFrame(raf);
        if (!duration) return;
        let t = video.currentTime;
        let i = pieceAt(t);

        if (!video.paused && previewToggle.checked && !pieces[i].keep) {
            const next = pieces.findIndex((p, j) => j > i && p.keep);
            if (next === -1) { video.pause(); }
            else { video.currentTime = pieces[next].start; t = pieces[next].start; i = next; }
        }

        playhead.style.left = `${(t / duration) * 100}%`;
        $('[data-time]').textContent = formatTime(t);
        applyZoomView(pieces[i]);
        playBtn.textContent = video.paused ? '▶' : '❚❚';
        playBtn.setAttribute('aria-label', video.paused ? 'Lecture' : 'Pause');
        if (!video.paused) raf = requestAnimationFrame(tick);
    }

    video.addEventListener('play', tick);
    video.addEventListener('pause', tick);
    video.addEventListener('seeked', tick);

    /* --- Actions --- */

    function togglePlay() {
        if (!duration) return;
        if (video.paused) {
            // En aperçu, on démarre sur un morceau gardé.
            const i = pieceAt(video.currentTime);
            if (previewToggle.checked && !pieces[i].keep) {
                const next = pieces.find((p, j) => j > i && p.keep) || pieces.find((p) => p.keep);
                if (next) video.currentTime = next.start;
            }
            if (video.currentTime >= duration - 0.05) video.currentTime = 0;
            video.play().catch(() => {});
        } else {
            video.pause();
        }
    }

    function seek(t) {
        video.currentTime = clamp(t, 0, duration);
        selected = pieceAt(video.currentTime);
        render();
    }

    function split(t = video.currentTime) {
        const i = pieceAt(t);
        const p = pieces[i];
        if (t - p.start < MIN_PIECE || p.end - t < MIN_PIECE) { toast('Trop près d\'une coupe existante.'); return false; }
        commit();
        pieces.splice(i, 1, { ...p, end: t }, { ...p, start: t });
        selected = i + 1;
        render();
        return true;
    }

    function toggleSelected() {
        commit();
        pieces[selected].keep = !pieces[selected].keep;
        render();
    }

    // Retire tout ce qui est avant (« in ») ou après (« out ») la tête de lecture.
    function trim(side) {
        let t = video.currentTime;
        const i = pieceAt(t);
        const p = pieces[i];
        // Trop près d'une coupe existante : on s'aligne dessus plutôt que de créer un mini-morceau.
        if (t - p.start < MIN_PIECE) t = p.start;
        else if (p.end - t < MIN_PIECE) t = p.end;
        commit();
        if (t > p.start && t < p.end) pieces.splice(i, 1, { ...p, end: t }, { ...p, start: t });
        pieces.forEach((q) => {
            if (side === 'in' && q.end <= t + 1e-6) q.keep = false;
            if (side === 'out' && q.start >= t - 1e-6) q.keep = false;
        });
        selected = pieceAt(side === 'in' ? t : Math.max(0, t - 0.001));
        render();
    }

    function step(delta) {
        if (!duration) return;
        video.pause();
        seek(video.currentTime + delta);
    }

    /* --- Souris sur la timeline --- */

    function timeFromEvent(e) {
        const r = timeline.getBoundingClientRect();
        return clamp((e.clientX - r.left) / r.width, 0, 1) * duration;
    }

    timeline.addEventListener('pointerdown', (e) => {
        if (!duration) return;
        timeline.setPointerCapture(e.pointerId);
        seek(timeFromEvent(e));
        const move = (ev) => seek(timeFromEvent(ev));
        const up = () => {
            timeline.removeEventListener('pointermove', move);
            timeline.removeEventListener('pointerup', up);
            timeline.removeEventListener('pointercancel', up);
        };
        timeline.addEventListener('pointermove', move);
        timeline.addEventListener('pointerup', up);
        timeline.addEventListener('pointercancel', up);
    });

    /* --- Zoom --- */

    let zoomCommitted = false;
    zoomInput.addEventListener('input', () => {
        if (!zoomCommitted) { commit(); zoomCommitted = true; }
        const p = pieces[selected];
        p.zoom = Number(zoomInput.value);
        // On place la tête de lecture dans le morceau pour voir le résultat.
        if (pieceAt(video.currentTime) !== selected) video.currentTime = p.start + 0.01;
        render();
    });
    zoomInput.addEventListener('change', () => { zoomCommitted = false; });

    $('[data-zoom-reset]').addEventListener('click', () => {
        const p = pieces[selected];
        if (!p) return;
        commit();
        Object.assign(p, { zoom: 1, fx: 0.5, fy: 0.5 });
        render();
    });

    stage.addEventListener('click', (e) => {
        const p = pieces[selected];
        if (!p || !p.keep || p.zoom <= 1.001) return;
        const r = stage.getBoundingClientRect();
        const lx = (e.clientX - r.left) / r.width;
        const ly = (e.clientY - r.top) / r.height;
        // Le point cliqué est dans l'image zoomée : on le ramène à l'image d'origine.
        const shown = pieces[pieceAt(video.currentTime)] === p ? cropFor(p, 1, 1) : { sx: 0, sy: 0, sw: 1, sh: 1 };
        commit();
        p.fx = clamp(shown.sx + lx * shown.sw, 0, 1);
        p.fy = clamp(shown.sy + ly * shown.sh, 0, 1);
        if (pieceAt(video.currentTime) !== selected) video.currentTime = p.start + 0.01;
        render();
    });

    /* --- Boutons & clavier --- */

    /* --- Volume d'écoute (n'a aucun effet sur le fichier enregistré) --- */

    const volumeInput = $('[data-volume]');
    const muteBtn = $('[data-mute]');
    const VOLUME_KEY = 'kio.volume.v1';

    function applyVolume() {
        const label = video.muted || video.volume === 0 ? 'Muet' : 'Son';
        muteBtn.textContent = label;
        muteBtn.setAttribute('aria-pressed', String(video.muted));
        volumeInput.value = video.muted ? 0 : video.volume;
        $('[data-volume-value]').textContent = video.muted ? '0' : String(Math.round(video.volume * 100));
        const done = $('[data-done-video]');
        done.volume = video.volume;
        done.muted = video.muted;
        try { localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume: video.volume, muted: video.muted })); } catch { /* rien */ }
    }

    function toggleMute() {
        if (video.muted || video.volume === 0) {
            video.muted = false;
            if (video.volume === 0) video.volume = 0.5;
        } else {
            video.muted = true;
        }
        applyVolume();
    }

    try {
        const saved = JSON.parse(localStorage.getItem(VOLUME_KEY));
        video.volume = saved ? clamp(saved.volume, 0, 1) : 0.5;
        video.muted = !!saved?.muted;
    } catch { video.volume = 0.5; }
    applyVolume();

    volumeInput.addEventListener('input', () => {
        video.volume = Number(volumeInput.value);
        video.muted = video.volume === 0;
        applyVolume();
    });
    muteBtn.addEventListener('click', toggleMute);
    // Le lecteur de la page de confirmation partage le même réglage.
    $('[data-done-video]').addEventListener('volumechange', (e) => {
        if (e.target.volume === video.volume && e.target.muted === video.muted) return;
        video.volume = e.target.volume;
        video.muted = e.target.muted;
        applyVolume();
    });

    playBtn.addEventListener('click', togglePlay);
    $('[data-split]').addEventListener('click', () => split());
    $('[data-trim-in]').addEventListener('click', () => trim('in'));
    $('[data-trim-out]').addEventListener('click', () => trim('out'));
    $('[data-undo]').addEventListener('click', undo);
    $('[data-toggle-piece]').addEventListener('click', toggleSelected);
    previewToggle.addEventListener('change', tick);

    document.addEventListener('keydown', (e) => {
        if (document.body.dataset.view !== 'edit' || !duration) return;
        if (!$('[data-save-modal]').hidden) return;
        if (e.target.closest('input[type="text"], input[type="search"], input[type="range"], select, textarea')) return;
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const actions = {
            ' ': togglePlay,
            s: () => split(),
            x: toggleSelected,
            delete: toggleSelected,
            backspace: toggleSelected,
            i: () => trim('in'),
            o: () => trim('out'),
            m: toggleMute,
            arrowup: () => { video.muted = false; video.volume = clamp(video.volume + 0.05, 0, 1); applyVolume(); },
            arrowdown: () => { video.volume = clamp(video.volume - 0.05, 0, 1); applyVolume(); },
            p: () => { previewToggle.checked = !previewToggle.checked; toast(previewToggle.checked ? 'Aperçu du montage activé' : 'Lecture de la vidéo entière'); },
            arrowleft: () => step(e.shiftKey ? -5 : -1),
            arrowright: () => step(e.shiftKey ? 5 : 1),
            ',': () => step(-1 / 30),
            '.': () => step(1 / 30),
        };
        if (actions[k]) {
            e.preventDefault();
            if (e.target instanceof HTMLButtonElement) e.target.blur();
            actions[k]();
        }
    });

    return {
        enter,
        leave,
        get rec() { return rec; },
        get url() { return url; },
        keptPieces: () => pieces.filter((p) => p.keep && p.end - p.start >= MIN_PIECE).map((p) => ({ ...p })),
        finalDuration,
        cropFor,
    };
})();

/* ----------------------------------------------------------
   Enregistrement : on rejoue le montage dans un canvas
   et on l'enregistre avec MediaRecorder.
   ---------------------------------------------------------- */

const exporter = (() => {
    const modal = $('[data-save-modal]');
    const form = $('[data-save-form]');
    const progress = $('[data-save-progress]');
    const bar = $('[data-progress-bar]');
    const text = $('[data-progress-text]');
    const nameInput = $('[data-save-name]');
    let aborted = false;
    let running = false;

    function pickFormat() {
        const candidates = [
            'video/mp4;codecs=avc1.640033,mp4a.40.2',
            'video/mp4;codecs=avc1,mp4a.40.2',
            'video/mp4',
            'video/webm;codecs=vp9,opus',
            'video/webm;codecs=vp8,opus',
            'video/webm',
        ];
        const mime = candidates.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
        if (!mime) return null;
        return { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
    }

    function open() {
        const fmt = pickFormat();
        if (!fmt) { toast('Ce navigateur ne sait pas enregistrer de vidéo. Essaie Chrome ou Edge.'); return; }
        if (editor.finalDuration() < 0.1) { toast('Garde au moins un morceau avant d\'enregistrer.'); return; }
        const base = editor.rec.name.replace(/\.mp4$/i, '');
        nameInput.value = `${base}_cut`;
        $('[data-save-format]').textContent = `Format : ${fmt.ext.toUpperCase()} · durée finale ${formatTime(editor.finalDuration())}`;
        form.hidden = false;
        progress.hidden = true;
        modal.hidden = false;
        nameInput.focus();
        nameInput.select();
    }

    function close() {
        if (running) return;
        modal.hidden = true;
    }

    async function start() {
        const fmt = pickFormat();
        const safe = (nameInput.value.trim() || 'rec_cut').replace(/[\\/:*?"<>|]+/g, '_');
        const filename = `${safe}.${fmt.ext}`;

        // On demande l'emplacement tout de suite, tant que le clic est « frais ».
        let target = null;
        if ('showSaveFilePicker' in window) {
            try {
                target = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{ description: 'Vidéo', accept: { [fmt.mime.split(';')[0]]: [`.${fmt.ext}`] } }],
                });
            } catch (err) {
                if (err.name === 'AbortError') return;
                target = null;
            }
        }

        $('[data-video]').pause();
        bar.style.width = '0';
        text.textContent = 'Préparation…';
        form.hidden = true;
        progress.hidden = false;
        aborted = false;
        running = true;

        try {
            const blob = await render(fmt);
            if (aborted) { toast('Enregistrement arrêté.'); return; }
            let where;
            if (target) {
                const w = await target.createWritable();
                await w.write(blob);
                await w.close();
                where = `${target.name} (emplacement choisi)`;
            } else {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = filename;
                document.body.append(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 60000);
                where = `${filename} (dossier Téléchargements)`;
            }
            if (state.lastExport?.url) URL.revokeObjectURL(state.lastExport.url);
            state.lastExport = {
                rec: editor.rec,
                where,
                size: blob.size,
                duration: editor.finalDuration(),
                pieces: editor.keptPieces().length,
                format: fmt.ext.toUpperCase(),
                url: URL.createObjectURL(blob),
            };
            running = false;
            modal.hidden = true;
            go('done');
        } catch (err) {
            console.error(err);
            toast('Un souci pendant l\'enregistrement : ' + (err.message || err));
        } finally {
            running = false;
            modal.hidden = true;
        }
    }

    async function render(fmt) {
        const pieces = editor.keptPieces();
        const total = pieces.reduce((s, p) => s + (p.end - p.start), 0);

        const v = document.createElement('video');
        v.src = editor.url;
        v.playsInline = true;
        v.preload = 'auto';
        await once(v, 'loadedmetadata');

        const W = v.videoWidth;
        const H = v.videoHeight;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');

        const stream = canvas.captureStream(60);
        const audio = new AudioContext();
        await audio.resume();
        const source = audio.createMediaElementSource(v);
        const dest = audio.createMediaStreamDestination();
        source.connect(dest); // vers l'enregistrement seulement : rien ne sort des haut-parleurs
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));

        const recorder = new MediaRecorder(stream, {
            mimeType: fmt.mime,
            videoBitsPerSecond: clamp(Math.round(W * H * 60 * 0.09), 4e6, 40e6),
            audioBitsPerSecond: 192000,
        });
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        const stopped = new Promise((resolve) => { recorder.onstop = resolve; });

        let done = 0;
        const started = performance.now();
        const draw = (p) => {
            const c = editor.cropFor(p, W, H);
            ctx.drawImage(v, c.sx, c.sy, c.sw, c.sh, 0, 0, W, H);
        };
        const report = (inPiece) => {
            const ratio = clamp((done + inPiece) / total, 0, 1);
            bar.style.width = `${ratio * 100}%`;
            const elapsed = (performance.now() - started) / 1000;
            const left = ratio > 0.02 ? elapsed / ratio - elapsed : total - (done + inPiece);
            text.textContent = `${Math.round(ratio * 100)} % · encore environ ${formatTime(Math.max(0, left), false)}`;
        };

        // Onglet caché = plus d'images dessinées : on met tout en pause en attendant le retour.
        let pausedByTab = false;
        const onVisibility = () => {
            if (document.hidden && !v.paused) {
                pausedByTab = true;
                v.pause();
                if (recorder.state === 'recording') recorder.pause();
            } else if (!document.hidden && pausedByTab) {
                pausedByTab = false;
                if (recorder.state === 'paused') recorder.resume();
                v.play().catch(() => {});
            }
        };
        document.addEventListener('visibilitychange', onVisibility);

        try {
            for (let i = 0; i < pieces.length && !aborted; i++) {
                const p = pieces[i];
                v.currentTime = p.start;
                await once(v, 'seeked');
                draw(p);
                if (recorder.state === 'inactive') recorder.start(1000); else recorder.resume();

                await v.play();
                await new Promise((resolve) => {
                    const frame = () => {
                        if (aborted || v.ended || v.currentTime >= p.end - 0.005) { resolve(); return; }
                        if (!pausedByTab) {
                            draw(p);
                            report(v.currentTime - p.start);
                        }
                        requestAnimationFrame(frame);
                    };
                    requestAnimationFrame(frame);
                    v.addEventListener('ended', resolve, { once: true });
                });
                v.pause();
                recorder.pause();
                done += p.end - p.start;
                report(0);
            }
        } finally {
            document.removeEventListener('visibilitychange', onVisibility);
            if (recorder.state !== 'inactive') recorder.stop();
            await stopped;
            audio.close();
            v.removeAttribute('src');
            v.load();
        }
        return new Blob(chunks, { type: fmt.mime.split(';')[0] });
    }

    $('[data-save]').addEventListener('click', open);
    $('[data-save-cancel]').addEventListener('click', close);
    $('[data-save-go]').addEventListener('click', start);
    $('[data-save-abort]').addEventListener('click', () => { aborted = true; });
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });
    window.addEventListener('beforeunload', (e) => { if (running) { e.preventDefault(); e.returnValue = ''; } });

    return { get running() { return running; } };
})();

/* ----------------------------------------------------------
   Confirmation
   ---------------------------------------------------------- */

function renderDone() {
    const x = state.lastExport;
    $('[data-done-details]').innerHTML = `
        <dt>Rec d'origine</dt><dd>${escapeHtml(x.rec.name)}</dd>
        <dt>Enregistré sous</dt><dd>${escapeHtml(x.where)}</dd>
        <dt>Durée</dt><dd>${formatTime(x.duration)} · ${x.pieces} morceau${x.pieces > 1 ? 'x' : ''}</dd>
        <dt>Poids</dt><dd>${formatSize(x.size)} · ${x.format}</dd>`;
    const v = $('[data-done-video]');
    if (v.src !== x.url) v.src = x.url;
    $('[data-done-again]').onclick = (e) => {
        e.preventDefault();
        state.current = x.rec;
        go('edit');
    };
}

/* ----------------------------------------------------------
   Fond : les illustrations
   Pour ajouter une image : la déposer dans img/ et ajouter une ligne ici.
   - pos   : point de l'image à garder visible (comme background-position)
   - home  : true = fait partie du diaporama de l'accueil (images assez grandes)
   ---------------------------------------------------------- */

const SCENES = [
    { id: 'colline', src: 'img/701058_68ad639da4711.jpg',    title: 'Sur la colline',              credit: 'Frieren — visuel de l\'anime', pos: '60% 30%', home: true },
    { id: 'foret',   src: 'img/images.jpg',                  title: 'Sous les arbres',             credit: 'Frieren — capture de l\'anime', pos: 'center', home: false },
];

// Quelle image derrière quelle vue, nette ou floue.
const VIEW_SCENES = {
    setup:   { scene: "foret",   soft: true },
    library: { scene: 'colline', soft: true },
    edit:    { scene: 'foret',   soft: true },
    done:    { scene: 'colline', soft: false },
};

const backdrop = (() => {
    const box = $('[data-slides]');
    const index = $('[data-slide-index]');
    const SLIDE_MS = 9000;
    const homeScenes = SCENES.filter((s) => s.home);
    const els = new Map();
    let homeAt = 0;
    let timer = 0;
    let shown = null;

    SCENES.forEach((s) => {
        const el = document.createElement('div');
        el.className = 'slide';
        el.style.setProperty('--pos', s.pos);
        el.dataset.src = s.src;
        box.append(el);
        els.set(s.id, el);
    });

    // Les images ne sont chargées qu'au moment d'être montrées.
    function show(scene) {
        const el = els.get(scene.id);
        if (!el.style.backgroundImage) el.style.backgroundImage = `url("${scene.src}")`;
        if (shown === el) return;
        shown?.classList.remove('is-active');
        // Relance l'animation de dérive lente.
        el.classList.remove('is-active');
        void el.offsetWidth;
        el.classList.add('is-active');
        shown = el;
    }

    function renderIndex() {
        index.replaceChildren();
        // Une seule image : pas besoin de compteur.
        index.hidden = homeScenes.length < 2;
        index.style.setProperty('--slide-ms', `${SLIDE_MS}ms`);
        homeScenes.forEach((s, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = String(i + 1).padStart(2, '0');
            b.setAttribute('aria-label', `Scène ${i + 1} : ${s.title}`);
            b.setAttribute('aria-current', String(i === homeAt));
            b.addEventListener('click', () => goTo(i));
            index.append(b);
            if (i === homeAt) {
                const track = document.createElement('span');
                track.className = 'slide-track';
                track.innerHTML = '<span></span>';
                index.append(track);
                if (timer) requestAnimationFrame(() => track.firstChild.classList.add('is-running'));
            }
        });
        const s = homeScenes[homeAt];
        $('[data-slide-credit]').textContent = s.credit;
    }

    function goTo(i) {
        homeAt = (i + homeScenes.length) % homeScenes.length;
        show(homeScenes[homeAt]);
        restart();
    }

    function restart() {
        clearTimeout(timer);
        timer = homeScenes.length > 1 ? setTimeout(() => goTo(homeAt + 1), SLIDE_MS) : 0;
        renderIndex();
    }

    function setView(view) {
        if (view === 'home') {
            document.body.classList.remove('is-soft');
            show(homeScenes[homeAt]);
            restart();
            return;
        }
        clearTimeout(timer);
        timer = 0;
        const conf = VIEW_SCENES[view] || VIEW_SCENES.library;
        document.body.classList.toggle('is-soft', conf.soft);
        show(SCENES.find((s) => s.id === conf.scene) || SCENES[0]);
    }

    // Un léger grain, comme sur un papier imprimé.
    (function grain() {
        const c = document.createElement('canvas');
        c.width = c.height = 160;
        const ctx = c.getContext('2d');
        const img = ctx.createImageData(160, 160);
        for (let i = 0; i < img.data.length; i += 4) {
            const v = Math.random() * 255;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
            img.data[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        $('.grain').style.backgroundImage = `url(${c.toDataURL()})`;
    })();

    return { setView };
})();

function startClock() {
    const el = $('[data-clock]');
    const fmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const tickClock = () => { el.textContent = fmt.format(new Date()); };
    tickClock();
    setInterval(tickClock, 15000);
}

/* ----------------------------------------------------------
   Mode contemplation : on cache l'interface, il ne reste que l'image
   ---------------------------------------------------------- */

function toggleContemplation(force) {
    const on = document.body.classList.toggle('contemplating', force);
    $('[data-contemplate-label]').textContent = on ? 'Afficher l\'interface' : 'Masquer l\'interface';
}

$('[data-contemplate]').addEventListener('click', () => toggleContemplation());
document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if (document.body.dataset.view === 'edit') return;
    if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey) toggleContemplation();
    if (e.key === 'Escape') toggleContemplation(false);
});

/* ----------------------------------------------------------
   Démarrage
   ---------------------------------------------------------- */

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
