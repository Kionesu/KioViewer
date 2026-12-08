'use strict';

// Miniatures des vidéos dans la bibliothèque et l'éditeur

const thumbs = (() => {
    const cache = new Map();
    const targets = new WeakMap();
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

    const keyOf = (rec) => `${rec.key}|${rec.size}|${rec.modified}`;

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
        } catch {}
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
                .catch(() => {})
                .finally(() => { busy--; pump(); });
        }
    }

    return {
        observe(el, rec) {
            targets.set(el, rec);
            const hit = cache.get(keyOf(rec));
            if (hit) apply(el, rec, hit);
            else io.observe(el);
        },
        reset() { queue = []; io.disconnect(); },
        grab,
    };
})();
