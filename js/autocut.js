'use strict';

const autocut = (() => {
    const STEP = 0.05;

    const MODES = {
        light:  { label: 'Léger',    ratio: 0.22, minGap: 2,   pad: 0.5,  minCut: 1 },
        normal: { label: 'Normal',   ratio: 0.3,  minGap: 1.2, pad: 0.3,  minCut: 0.6 },
        strong: { label: 'Agressif', ratio: 0.4,  minGap: 0.7, pad: 0.15, minCut: 0.4 },
    };

    const cache = new WeakMap();

    function accumulate(sums, counts, buffer, offset) {
        const sr = buffer.sampleRate;
        const channels = [];
        for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
        const n = buffer.length;
        for (let i = 0; i < n; i++) {
            let v = 0;
            for (const ch of channels) v += ch[i];
            v /= channels.length;
            const bin = Math.floor((offset + i / sr) / STEP);
            if (bin < 0 || bin >= sums.length) continue;
            sums[bin] += v * v;
            counts[bin]++;
        }
    }

    function toDb(sums, counts) {
        const db = new Float32Array(sums.length);
        for (let i = 0; i < db.length; i++) {
            db[i] = counts[i] ? 10 * Math.log10(sums[i] / counts[i] + 1e-10) : -100;
        }
        return db;
    }

    async function readWithMediabunny(file, duration, onProgress) {
        const MB = window.Mediabunny;
        if (!MB || !('AudioDecoder' in window)) return null;
        const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
        const track = await input.getPrimaryAudioTrack();
        if (!track) return { silent: true };
        if (!(await track.canDecode())) return null;

        const bins = Math.ceil(duration / STEP) + 1;
        const sums = new Float64Array(bins);
        const counts = new Uint32Array(bins);
        const sink = new MB.AudioBufferSink(track);
        for await (const { buffer, timestamp } of sink.buffers()) {
            accumulate(sums, counts, buffer, timestamp);
            onProgress?.(clamp(timestamp / duration, 0, 1));
        }
        return { levels: toDb(sums, counts) };
    }

    async function readWithWebAudio(file, duration) {
        if (file.size > 600 * 1024 * 1024) throw new Error('too-big');
        const ctx = new OfflineAudioContext(1, 1, 44100);
        const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
        const bins = Math.ceil(duration / STEP) + 1;
        const sums = new Float64Array(bins);
        const counts = new Uint32Array(bins);
        accumulate(sums, counts, buffer, 0);
        return { levels: toDb(sums, counts) };
    }

    async function analyse(file, duration, onProgress) {
        if (cache.has(file)) return cache.get(file);
        let result = null;
        try { result = await readWithMediabunny(file, duration, onProgress); } catch {}
        if (!result) result = await readWithWebAudio(file, duration);
        cache.set(file, result);
        return result;
    }

    function percentile(sorted, q) {
        return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
    }

    function smooth(levels) {
        const out = new Float32Array(levels.length);
        for (let i = 0; i < levels.length; i++) {
            out[i] = Math.max(levels[i - 1] ?? -100, levels[i], levels[i + 1] ?? -100);
        }
        return out;
    }

    function findGaps(levels, duration, mode) {
        const cfg = MODES[mode];
        const sm = smooth(levels);
        const sorted = Float32Array.from(sm).sort();
        const floor = percentile(sorted, 0.1);
        const peak = percentile(sorted, 0.95);
        if (peak - floor < 6) return [];

        const threshold = Math.max(floor + 3, floor + cfg.ratio * (peak - floor));
        const gaps = [];
        let start = -1;
        for (let i = 0; i <= sm.length; i++) {
            const quiet = i < sm.length && sm[i] < threshold;
            if (quiet && start === -1) start = i;
            if (!quiet && start !== -1) {
                const a = start * STEP;
                const b = Math.min(duration, i * STEP);
                if (b - a >= cfg.minGap) {
                    const from = a <= 0 ? 0 : a + cfg.pad;
                    const to = b >= duration - STEP ? duration : b - cfg.pad;
                    if (to - from >= cfg.minCut) gaps.push([from, to]);
                }
                start = -1;
            }
        }
        return gaps;
    }

    return { MODES, analyse, findGaps };
})();
