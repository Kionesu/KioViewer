'use strict';

// Enregistrement du clip final

const exporter = (() => {
    const MB = window.Mediabunny;
    const modal = $('[data-save-modal]');
    const form = $('[data-save-form]');
    const progress = $('[data-save-progress]');
    const bar = $('[data-progress-bar]');
    const text = $('[data-progress-text]');
    const note = $('[data-save-note]');
    const nameInput = $('[data-save-name]');
    let aborted = false;
    let running = false;
    let fmt = null;
    let prep = null;

    // Méthode rapide

    async function prepareFast(file) {
        if (!MB || !('VideoEncoder' in window) || !('OffscreenCanvas' in window)) return null;
        try {
            const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
            const video = await input.getPrimaryVideoTrack();
            if (!video || video.rotation !== 0 || !(await video.canDecode())) return null;

            const audio = await input.getPrimaryAudioTrack();
            if (audio && !new MB.Mp4OutputFormat().getSupportedAudioCodecs().includes(audio.codec)) return null;

            const width = video.displayWidth;
            const height = video.displayHeight;
            const stats = await video.computePacketStats();
            const frameRate = Math.round(stats.averagePacketRate * 100) / 100;

            // même codec que la source si possible, sinon H.264 avec un peu plus de débit
            const sameCodec = video.codec === 'hevc' && await MB.canEncodeVideo('hevc', { width, height });
            const codec = sameCodec ? 'hevc' : 'avc';
            const factor = codec === 'avc' && video.codec !== 'avc' ? 1.4 : 1.1;
            const bitrate = Math.round(clamp(stats.averageBitrate * factor, 4e6, 150e6));
            if (!(await MB.canEncodeVideo(codec, { width, height, bitrate, frameRate }))) return null;

            return { input, video, audio, width, height, bitrate, codec, frameRate };
        } catch (err) {
            console.warn(err);
            return null;
        }
    }

    async function renderFast(pieces, handle) {
        const { video, audio, width, height, bitrate, codec, frameRate } = prep;
        const total = pieces.reduce((s, p) => s + (p.end - p.start), 0);
        const target = handle ? new MB.StreamTarget(await handle.createWritable(), { chunked: true }) : new MB.BufferTarget();
        const output = new MB.Output({
            format: new MB.Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }),
            target,
        });

        const videoSource = new MB.VideoSampleSource({ codec, bitrate, bitrateMode: 'variable', latencyMode: 'quality' });
        output.addVideoTrack(videoSource, { frameRate });
        const audioSource = audio ? new MB.EncodedAudioPacketSource(audio.codec) : null;
        if (audioSource) output.addAudioTrack(audioSource);
        await output.start();

        const started = performance.now();
        const report = (doneSec) => {
            const ratio = clamp(doneSec / total, 0, 1);
            bar.style.width = `${ratio * 100}%`;
            const elapsed = (performance.now() - started) / 1000;
            const left = ratio > 0.02 ? elapsed / ratio - elapsed : null;
            text.textContent = `${Math.round(ratio * 100)} %` + (left === null ? '' : ` · encore environ ${formatTime(Math.max(0, left), false)}`);
        };

        async function videoLoop() {
            const sink = new MB.VideoSampleSink(video);
            const canvas = new OffscreenCanvas(width, height);
            const ctx = canvas.getContext('2d');
            const half = 0.5 / frameRate;
            let offset = 0;

            for (const p of pieces) {
                const zoomed = (p.zoom || 1) > 1.001;
                const c = zoomed ? editor.cropFor(p, width, height) : null;

                for await (const sample of sink.samples(p.start, p.end)) {
                    if (aborted) { sample.close(); return; }
                    if (sample.timestamp < p.start - half || sample.timestamp >= p.end - half) { sample.close(); continue; }
                    const ts = offset + Math.max(0, sample.timestamp - p.start);
                    const dur = sample.duration || 1 / frameRate;

                    let out = sample;
                    if (zoomed) {
                        sample.draw(ctx, c.sx, c.sy, c.sw, c.sh, 0, 0, width, height);
                        sample.close();
                        out = new MB.VideoSample(new VideoFrame(canvas, {
                            timestamp: Math.round(ts * 1e6),
                            duration: Math.round(dur * 1e6),
                        }));
                    } else {
                        sample.setTimestamp(ts);
                        sample.setDuration(dur);
                    }
                    await videoSource.add(out);
                    out.close();
                    report(ts + dur);
                }
                offset += p.end - p.start;
            }
        }

        async function audioLoop() {
            const sink = new MB.EncodedPacketSink(audio);
            const decoderConfig = await audio.getDecoderConfig();
            let offset = 0;
            let first = true;

            for (const p of pieces) {
                const from = (await sink.getPacket(p.start)) || (await sink.getFirstPacket());
                if (!from) break;
                for await (const packet of sink.packets(from)) {
                    if (aborted) return;
                    if (packet.timestamp >= p.end) break;
                    if (packet.timestamp + packet.duration <= p.start) continue;
                    const ts = offset + Math.max(0, packet.timestamp - p.start);
                    await audioSource.add(packet.clone({ timestamp: ts }), first ? { decoderConfig } : undefined);
                    first = false;
                }
                offset += p.end - p.start;
            }
        }

        try {
            await Promise.all([videoLoop(), audio ? audioLoop() : null]);
            if (aborted) { await output.cancel(); return null; }
            await output.finalize();
        } catch (err) {
            await output.cancel().catch(() => {});
            throw err;
        }

        return handle ? await handle.getFile() : new Blob([target.buffer], { type: 'video/mp4' });
    }

    // Méthode de secours

    function pickRecorderFormat() {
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
        return { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm', fast: false };
    }

    async function renderRealtime(pieces) {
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
        return aborted ? null : new Blob(chunks, { type: fmt.mime.split(';')[0] });
    }

    // Fenêtre d'enregistrement

    async function open() {
        if (editor.finalDuration() < 0.1) { toast('Garde au moins un morceau avant d\'enregistrer.'); return; }
        prep?.input.dispose();
        prep = await prepareFast(editor.rec.file);
        fmt = prep ? { mime: 'video/mp4', ext: 'mp4', fast: true } : pickRecorderFormat();
        if (!fmt) { toast('Ce navigateur ne sait pas enregistrer de vidéo. Essaie Chrome ou Edge.'); return; }

        const base = editor.rec.name.replace(/\.mp4$/i, '');
        nameInput.value = `${base}_cut`;
        $('[data-save-format]').textContent = `Format : ${fmt.ext.toUpperCase()} · durée finale ${formatTime(editor.finalDuration())}`;
        note.textContent = fmt.fast
            ? 'Export rapide : la vidéo est traitée image par image et le son est gardé tel quel.'
            : 'Le montage est rejoué en temps réel pour être enregistré : garde cet onglet ouvert et visible pendant ce temps.';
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
        if (running || !fmt) return;
        const safe = (nameInput.value.trim() || 'rec_cut').replace(/[\\/:*?"<>|]+/g, '_');
        const filename = `${safe}.${fmt.ext}`;

        let handle = null;
        if ('showSaveFilePicker' in window) {
            try {
                handle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{ description: 'Vidéo', accept: { [fmt.mime.split(';')[0]]: [`.${fmt.ext}`] } }],
                });
            } catch (err) {
                if (err.name === 'AbortError') return;
                handle = null;
            }
        }

        $('[data-video]').pause();
        bar.style.width = '0';
        text.textContent = 'Préparation…';
        form.hidden = true;
        progress.hidden = false;
        aborted = false;
        running = true;

        const pieces = editor.keptPieces();
        try {
            let blob;
            if (fmt.fast) {
                blob = await renderFast(pieces, handle);
            } else {
                blob = await renderRealtime(pieces);
                if (blob && handle) {
                    const w = await handle.createWritable();
                    await w.write(blob);
                    await w.close();
                }
            }
            if (!blob) { toast('Enregistrement arrêté.'); return; }

            let where;
            if (handle) {
                where = `${handle.name} (emplacement choisi)`;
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
                pieces: pieces.length,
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
