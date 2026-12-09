'use strict';

// Page Montage : coupes, zoom, lecture, raccourcis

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
        const i = pieces.findIndex((p) => t >= p.start - 1e-3 && t < p.end - 1e-3);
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
        levels = null;
        autoApplied = null;
        waveform.hidden = true;
        autoInfo.hidden = true;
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

    // Rendu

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

    function tick() {
        cancelAnimationFrame(raf);
        if (!duration) return;
        let t = video.currentTime;
        let i = pieceAt(t);

        if (!video.paused && !video.seeking && previewToggle.checked && !pieces[i].keep) {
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

    // Actions

    function togglePlay() {
        if (!duration) return;
        if (video.paused) {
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

    function trim(side) {
        let t = video.currentTime;
        const i = pieceAt(t);
        const p = pieces[i];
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

    // Souris sur la timeline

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

    // Zoom

    let zoomCommitted = false;
    zoomInput.addEventListener('input', () => {
        if (!zoomCommitted) { commit(); zoomCommitted = true; }
        const p = pieces[selected];
        p.zoom = Number(zoomInput.value);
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
        const shown = pieces[pieceAt(video.currentTime)] === p ? cropFor(p, 1, 1) : { sx: 0, sy: 0, sw: 1, sh: 1 };
        commit();
        p.fx = clamp(shown.sx + lx * shown.sw, 0, 1);
        p.fy = clamp(shown.sy + ly * shown.sh, 0, 1);
        if (pieceAt(video.currentTime) !== selected) video.currentTime = p.start + 0.01;
        render();
    });

    // Autocut

    const waveform = $('[data-waveform]');
    const autoBtn = $('[data-autocut]');
    const autoInfo = $('[data-auto-info]');
    const AUTO_KEY = 'kio.autocut.v1';
    let autoMode = localStorage.getItem(AUTO_KEY) || 'normal';
    if (!autocut.MODES[autoMode]) autoMode = 'normal';
    let autoApplied = null;
    let autoBusy = false;
    let levels = null;

    function showMode() {
        $$('[data-auto-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.autoMode === autoMode)));
    }

    function drawWaveform() {
        if (!levels || !duration) return;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.round(timeline.clientWidth * dpr);
        const h = Math.round(timeline.clientHeight * dpr);
        waveform.width = w;
        waveform.height = h;
        const ctx = waveform.getContext('2d');
        const sorted = Float32Array.from(levels).sort();
        const low = sorted[Math.floor(sorted.length * 0.05)];
        const high = sorted[sorted.length - 1];
        const range = Math.max(1, high - low);
        const per = levels.length / w;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        for (let x = 0; x < w; x++) {
            let peak = -100;
            const end = Math.min(levels.length, Math.ceil((x + 1) * per));
            for (let i = Math.floor(x * per); i < end; i++) peak = Math.max(peak, levels[i]);
            const v = clamp((peak - low) / range, 0, 1);
            const bar = Math.max(dpr, v * h * 0.5);
            ctx.fillRect(x, h - bar, 1, bar);
        }
        waveform.hidden = false;
    }

    new ResizeObserver(() => { if (!waveform.hidden) drawWaveform(); }).observe(timeline);

    function cutRanges(ranges) {
        const cuts = new Set(pieces.flatMap((p) => [p.start, p.end]));
        const snap = (t) => [...cuts].find((c) => Math.abs(c - t) < MIN_PIECE) ?? t;
        const kept = ranges.map(([a, b]) => [snap(a), snap(b)]).filter(([a, b]) => b - a >= MIN_PIECE);
        kept.forEach(([a, b]) => { cuts.add(a); cuts.add(b); });
        const bounds = [...cuts].sort((a, b) => a - b);
        const out = [];
        for (let k = 0; k < bounds.length - 1; k++) {
            const a = bounds[k];
            const b = bounds[k + 1];
            if (b - a < 1e-6) continue;
            const mid = (a + b) / 2;
            const src = pieceAt(mid);
            const keep = pieces[src].keep && !kept.some(([x, y]) => mid > x && mid < y);
            const last = out[out.length - 1];
            if (last && last.src === src && last.keep === keep) last.end = b;
            else out.push({ ...pieces[src], start: a, end: b, keep, src });
        }
        pieces = out.map(({ src, ...p }) => p);
    }

    async function runAutocut() {
        if (!duration || autoBusy) return;
        const mine = rec;
        if (autoApplied && snapshot() === autoApplied.after) {
            pieces = JSON.parse(autoApplied.before);
            if (history[history.length - 1] === autoApplied.before) history.pop();
            autoApplied = null;
        }

        autoBusy = true;
        autoBtn.disabled = true;
        autoBtn.textContent = 'Analyse du son…';
        try {
            const result = await autocut.analyse(rec.file, duration, (p) => {
                if (rec === mine) autoBtn.textContent = `Analyse du son… ${Math.round(p * 100)} %`;
            });
            if (rec !== mine) return;
            if (result.silent) { render(); toast('Ce rec n\'a pas de piste son.'); return; }
            levels = result.levels;
            drawWaveform();

            const before = snapshot();
            const lengthBefore = finalDuration();
            const gaps = autocut.findGaps(levels, duration, autoMode);
            if (gaps.length) {
                commit();
                cutRanges(gaps);
            }
            if (snapshot() === before) {
                if (gaps.length) history.pop();
                autoInfo.textContent = 'Aucun blanc assez long trouvé avec ce réglage.';
            } else {
                autoApplied = { before, after: snapshot() };
                const n = gaps.length;
                autoInfo.textContent = `${n} blanc${n > 1 ? 's' : ''} retiré${n > 1 ? 's' : ''} · −${formatTime(lengthBefore - finalDuration())}`;
            }
            autoInfo.hidden = false;
            selected = pieceAt(video.currentTime);
            render();
        } catch {
            if (rec === mine) toast('Impossible d\'analyser le son de ce rec.');
        } finally {
            autoBusy = false;
            autoBtn.disabled = false;
            autoBtn.textContent = 'Couper les blancs';
        }
    }

    $$('[data-auto-mode]').forEach((b) => b.addEventListener('click', () => {
        autoMode = b.dataset.autoMode;
        try { localStorage.setItem(AUTO_KEY, autoMode); } catch {}
        showMode();
        if (autoApplied && snapshot() === autoApplied.after) runAutocut();
    }));
    autoBtn.addEventListener('click', runAutocut);
    showMode();

    // Volume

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
        try { localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume: video.volume, muted: video.muted })); } catch {}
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
            a: runAutocut,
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
