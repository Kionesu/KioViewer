'use strict';

// Animations : intro au chargement, profondeur à la souris et particules de lumière

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

(function intro() {
    const el = $('[data-intro]');
    const end = () => {
        document.body.classList.remove('is-intro');
        setTimeout(() => el.remove(), 1500);
    };
    if (calm.matches) { el.remove(); document.body.classList.remove('is-intro'); return; }

    const title = $('[data-intro-title]');
    title.innerHTML = [...title.textContent].map((c, n) => `<span style="--n:${n}">${c}</span>`).join('');
    title.classList.add('is-split');

    let left = false;
    const leave = () => {
        if (left) return;
        left = true;
        el.classList.add('is-leaving');
        setTimeout(end, 250);
    };
    setTimeout(leave, 2300);
    el.addEventListener('click', leave);
})();

(function parallax() {
    if (calm.matches) return;
    const target = { x: 0, y: 0 };
    const now = { x: 0, y: 0 };
    let raf = 0;

    window.addEventListener('pointermove', (e) => {
        target.x = (e.clientX / window.innerWidth) * 2 - 1;
        target.y = (e.clientY / window.innerHeight) * 2 - 1;
        if (!raf) raf = requestAnimationFrame(step);
    });

    function step() {
        now.x += (target.x - now.x) * 0.06;
        now.y += (target.y - now.y) * 0.06;
        document.body.style.setProperty('--mx', now.x.toFixed(4));
        document.body.style.setProperty('--my', now.y.toFixed(4));
        const moving = Math.abs(target.x - now.x) > 0.001 || Math.abs(target.y - now.y) > 0.001;
        raf = moving ? requestAnimationFrame(step) : 0;
    }
})();

(function motes() {
    if (calm.matches) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'motes';
    $('.backdrop .wash').after(canvas);
    const ctx = canvas.getContext('2d');

    const COUNT = window.innerWidth < 820 ? 22 : 46;
    let w = 0, h = 0, dpr = 1;
    let motes = [];

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        w = window.innerWidth;
        h = window.innerHeight;
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function spawn(anywhere) {
        const depth = Math.random();
        return {
            x: Math.random() * w,
            y: anywhere ? Math.random() * h : h + 20,
            r: 0.8 + depth * 2.4,
            depth,
            speed: 0.12 + depth * 0.35,
            sway: 10 + Math.random() * 26,
            phase: Math.random() * Math.PI * 2,
            twinkle: 0.6 + Math.random() * 1.4,
            warm: Math.random() < 0.35,
        };
    }

    resize();
    motes = Array.from({ length: COUNT }, () => spawn(true));
    window.addEventListener('resize', resize);

    let last = performance.now();
    function frame(t) {
        const dt = Math.min((t - last) / 16.7, 3);
        last = t;
        ctx.clearRect(0, 0, w, h);

        const view = document.body.dataset.view;
        if (view !== 'edit' && !document.hidden) {
            const mx = parseFloat(document.body.style.getPropertyValue('--mx')) || 0;
            const my = parseFloat(document.body.style.getPropertyValue('--my')) || 0;
            for (let i = 0; i < motes.length; i++) {
                const m = motes[i];
                m.y -= m.speed * dt;
                m.phase += 0.008 * dt;
                if (m.y < -20) motes[i] = spawn(false);

                const x = m.x + Math.sin(m.phase) * m.sway - mx * 24 * m.depth;
                const y = m.y - my * 16 * m.depth;
                const glow = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 0.001 * m.twinkle + m.phase));
                const color = m.warm ? '226, 196, 128' : '255, 255, 250';

                const g = ctx.createRadialGradient(x, y, 0, x, y, m.r * 5);
                g.addColorStop(0, `rgba(${color}, ${glow})`);
                g.addColorStop(0.35, `rgba(${color}, ${glow * 0.35})`);
                g.addColorStop(1, `rgba(${color}, 0)`);
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(x, y, m.r * 5, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
})();
