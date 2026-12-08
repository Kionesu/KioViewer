'use strict';

// Images de fond et diaporama de l'accueil

const SCENES = [
    { id: 'colline', src: 'img/fonds/colline.jpg', title: 'Sur la colline',              credit: 'Frieren — visuel de l\'anime', pos: '60% 30%', home: true },
    { id: 'foret',   src: 'img/fonds/foret.jpg',   title: 'Sous les arbres',             credit: 'Frieren — capture de l\'anime', pos: 'center', home: false },
];

const VIEW_SCENES = {
    setup:   { scene: "foret",   soft: true },
    library: { scene: 'colline', soft: true },
    edit:    { scene: 'foret',   soft: true },
    done:    { scene: 'colline', soft: false },
    legal:   { scene: 'foret',   soft: true },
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

    function show(scene) {
        const el = els.get(scene.id);
        if (!el.style.backgroundImage) el.style.backgroundImage = `url("${scene.src}")`;
        if (shown === el) return;
        shown?.classList.remove('is-active');
        el.classList.remove('is-active');
        void el.offsetWidth;
        el.classList.add('is-active');
        shown = el;
    }

    function renderIndex() {
        index.replaceChildren();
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
