'use strict';

// Petites fonctions utilisées partout (sélecteurs, formats, messages)

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const supportsFS = 'showDirectoryPicker' in window;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
