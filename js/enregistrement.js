'use strict';

// Enregistrement du clip final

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
        source.connect(dest);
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

        // onglet caché = plus de frames, on met en pause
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
