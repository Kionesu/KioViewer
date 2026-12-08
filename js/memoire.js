'use strict';

// Ce que le site garde en mémoire : dossiers, miniatures, recs déjà ouverts

const state = {
    dirs: [],          // { id, name, role: 'main' | 'extra', handle?, files?, status }
    recs: [],
    scanned: false,
    scanning: null,
    filter: { folder: 'all', q: '', sort: 'date', unopenedOnly: false },
    current: null,
    lastExport: null,
};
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
        try { localStorage.setItem(this.KEY, JSON.stringify(all)); } catch {}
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
