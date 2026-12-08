'use strict';

// Page Dossiers : choix des dossiers et recherche des .mp4 dedans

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
    if (dir.role === 'main' && !silent) {
        const next = state.dirs.find((d) => d.role === 'extra');
        if (next) { next.role = 'main'; persistDir(next).catch(console.warn); }
    }
    state.recs = state.recs.filter((r) => r.dir !== dir);
    if (state.filter.folder !== 'all' && !state.recs.some((r) => r.folderKey === state.filter.folder)) state.filter.folder = 'all';
    renderSetup();
}

$('[data-add-extra]').addEventListener('click', () => pickDirectory('extra'));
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
            try { out.push(makeRec(dir, prefix + name, await entry.getFile())); } catch {}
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
