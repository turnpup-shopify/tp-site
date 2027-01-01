// Invent: six short exercises that take a person from a prompt to a saved idea.
// No build step. Ideas, drafts and the Verb Library index live in localStorage;
// photos and sketches live in IndexedDB. Nothing leaves the device.
//
// Routes (hash):
//   #/                 the six methods
//   #/hidden  #/broken  #/collision            idea-making flows (resume where you left off; ?fresh=1 starts over)
//   #/verbs   #/verbs/new                      Verb Library and the capture flow
//   #/change?id=…  #/check?id=…                One Change / Gut Check, optionally with an idea loaded
//   #/ideas?f=new|keep|rework|dropped          the idea grid (keep = prototype list, dropped = archive)
//   #/idea/<id>  #/saved/<id>                  one idea card; the screen after saving one

(function () {
    'use strict';

    // ---------- helpers ----------

    const $ = (sel, root) => (root || document).querySelector(sel);
    const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const pick = list => list[Math.floor(Math.random() * list.length)];
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

    function h(html) {
        const t = document.createElement('template');
        t.innerHTML = html.trim();
        return t.content.firstElementChild;
    }

    function toast(text) {
        const el = $('#toast');
        el.textContent = text;
        el.hidden = false;
        clearTimeout(toast.timer);
        toast.timer = setTimeout(() => { el.hidden = true; }, 3200);
    }

    // restart a CSS animation class on an element
    function replay(el, cls) {
        el.classList.remove(cls);
        void el.offsetWidth;
        el.classList.add(cls);
    }

    // true if text uses the name (or any real word of it), so "it's a duct" and "ducts" both count
    function mentions(text, name) {
        const t = norm(text), n = norm(name);
        if (!n) return false;
        if ((' ' + t + ' ').includes(' ' + n + ' ')) return true;
        const words = t.split(' ');
        return n.split(' ').filter(w => w.length >= 3).some(w =>
            words.some(x => x == w || x == w + 's' || x == w + 'es' || x + 's' == w));
    }

    // ---------- storage ----------

    const store = {
        get(key, fallback) {
            try {
                const v = localStorage.getItem('invent.' + key);
                return v == null ? fallback : JSON.parse(v);
            } catch (e) { return fallback; }
        },
        set(key, value) {
            try { localStorage.setItem('invent.' + key, JSON.stringify(value)); }
            catch (e) { toast('This browser won’t save. Private mode?'); }
        },
        del(key) {
            try { localStorage.removeItem('invent.' + key); } catch (e) {}
        },
    };

    // photos and sketches (data URLs) in IndexedDB, with an in-memory copy so a failed open still works for the session
    const blobs = (function () {
        const mem = {};
        let dbp = null;
        function db() {
            if (!dbp) {
                dbp = new Promise((resolve, reject) => {
                    const req = indexedDB.open('invent', 1);
                    req.onupgradeneeded = () => req.result.createObjectStore('blobs');
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => reject(req.error);
                });
            }
            return dbp;
        }
        function run(mode, fn) {
            return db().then(d => new Promise((resolve, reject) => {
                const tx = d.transaction('blobs', mode);
                const req = fn(tx.objectStore('blobs'));
                tx.oncomplete = () => resolve(req.result);
                tx.onerror = () => reject(tx.error);
            }));
        }
        return {
            put(key, value) {
                mem[key] = value;
                return run('readwrite', s => s.put(value, key)).catch(() => {});
            },
            get(key) {
                if (!key) return Promise.resolve(null);
                if (key in mem) return Promise.resolve(mem[key]);
                return run('readonly', s => s.get(key)).then(v => { if (v) mem[key] = v; return v || null; }).catch(() => null);
            },
        };
    })();

    function hydrate(root) {
        $$('img[data-blob]', root).forEach(img => {
            blobs.get(img.dataset.blob).then(src => { if (src) img.src = src; else img.hidden = true; });
        });
    }

    // shrink a photo so a month of them fits comfortably
    function readImage(file, max) {
        max = max || 1000;
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
                const c = document.createElement('canvas');
                c.width = Math.round(img.naturalWidth * s);
                c.height = Math.round(img.naturalHeight * s);
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                resolve(c.toDataURL('image/jpeg', 0.82));
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not an image')); };
            img.src = url;
        });
    }

    // ---------- starter content ----------

    const OBJECTS = [
        { id: 'dryer-duct', name: 'Dryer duct' },
        { id: 'cable-gland', name: 'Cable gland' },
        { id: 'egg-crate-foam', name: 'Egg crate foam' },
        { id: 'pipe-saddle-clamp', name: 'Pipe saddle clamp' },
        { id: 'hose-clamp', name: 'Hose clamp' },
        { id: 'traffic-cone', name: 'Traffic cone' },
        { id: 'pallet-strap', name: 'Pallet strap' },
        { id: 'bubble-wrap', name: 'Bubble wrap' },
        { id: 'drain-grate', name: 'Drain grate' },
        { id: 'binder-clip', name: 'Binder clip' },
        { id: 'paint-roller', name: 'Paint roller' },
        { id: 'milk-crate', name: 'Milk crate' },
    ];

    const VERBS = ['grips', 'stacks', 'sags', 'nests', 'coils', 'folds', 'clicks', 'rolls', 'stretches', 'drips', 'hinges', 'floats', 'filters', 'locks', 'peels', 'bounces'];

    const CATEGORIES = ['lamp', 'cabinet pull', 'hook', 'shelf', 'stool', 'tray', 'mirror', 'doorstop', 'vase', 'towel bar', 'desk organizer', 'doormat'];

    const RULES = {
        'Lamp': ['It has a base.', 'The shade is fixed.', 'It sits in one spot.', 'The cord is hidden.', 'It is one object.'],
        'Cabinet pull': ['It is rigid.', 'It is metal.', 'It is screwed on.', 'Every one matches.', 'It does nothing when untouched.'],
        'Chair': ['It has four legs.', 'It holds one person.', 'It is rigid.', 'It stays on the floor.', 'It looks the same when empty.'],
        'Hook': ['It is small.', 'It holds one thing.', 'It stays put.', 'It sticks out when empty.', 'It is screwed to a wall.'],
    };

    const SLOTS = ['Light', 'Seating', 'Storage', 'Hardware', 'Play'];

    const DIALS = [
        { name: 'Scale', stops: ['tiny', 'small', 'same', 'large', 'room size'] },
        { name: 'Material', stops: ['same', 'metal', 'wood', 'glass', 'rubber', 'fabric', 'paper'] },
        { name: 'Location', stops: ['same', 'wall', 'ceiling', 'floor', 'outdoors', 'bathroom', 'on the body'] },
        { name: 'Quantity', stops: ['same', 'a pair', 'a dozen', 'a hundred', 'endless'] },
    ];

    // shown only after someone finishes: early examples steer people toward copies
    const EXAMPLES = [
        { source: 'Dryer duct', does: 'Ribbed, hollow, bends around corners', job: 'Wall lamp that uses all three traits and still looks like duct' },
        { source: 'Cable gland', does: 'Grips whatever passes through it', job: 'Cabinet knob that clamps a rod, branch, or rope' },
        { source: 'Egg crate foam', does: 'Repeats soft peaks', job: 'Cast metal drawer pull with the same texture' },
        { source: 'Pipe saddle clamp', does: 'Holds a tube to a wall', job: 'Oversized brass towel bar bracket' },
        { source: 'Camera iris', does: 'Opens and closes', job: 'Lamp shade that dims by closing' },
    ];

    const METHODS = [
        { key: 'hidden', n: 1, name: 'Hidden Object', from: 'A dull object', to: 'A new job for it', time: '10 min' },
        { key: 'broken', n: 2, name: 'Broken Rule', from: 'A normal product', to: 'A stranger version of it', time: '10 min' },
        { key: 'verbs', n: 3, name: 'Verb Library', from: 'A photo of something overlooked', to: 'A saved behavior, such as “grips”', time: '1 min a day' },
        { key: 'collision', n: 4, name: 'Collision', from: 'A random verb and a product category', to: 'Three fast ideas', time: '3 min' },
        { key: 'change', n: 5, name: 'One Change', from: 'An idea or object', to: 'Four versions, each with one thing changed', time: '5 min' },
        { key: 'check', n: 6, name: 'Gut Check', from: 'A saved idea', to: 'Keep, rework, or drop', time: '2 min' },
    ];
    const methodName = key => key == 'riff' ? 'Riff' : (METHODS.find(m => m.key == key) || { name: key }).name;

    const STATUS = { new: 'New', keep: 'Prototype list', rework: 'Rework', dropped: 'Archived' };

    const VAGUE_BUYERS = ['everyone', 'everybody', 'anyone', 'anybody', 'all', 'people', 'all people', 'most people', 'customers', 'consumers',
        'users', 'the public', 'general public', 'whoever', 'someone', 'somebody', 'humans', 'the world', 'the masses', 'me'];
    function vagueBuyer(text) {
        const n = norm(text);
        return n.length < 3 || VAGUE_BUYERS.includes(n) || /^(everyone|everybody|anyone|anybody)\b/.test(n);
    }

    // line drawings for the starter objects (120 x 120, stroke = currentColor)
    const ART = {
        'dryer-duct': () => {
            let s = '<path d="M18 38 A64 64 0 0 1 82 102"/><path d="M18 70 A32 32 0 0 1 50 102"/><path d="M18 38 V70 M50 102 H82"/>';
            for (let a = -82.5; a < 0; a += 7.5) {
                const r = a * Math.PI / 180, c = Math.cos(r), n = Math.sin(r);
                s += `<path stroke-width="2" d="M${(18 + 32 * c).toFixed(1)} ${(102 + 32 * n).toFixed(1)} L${(18 + 64 * c).toFixed(1)} ${(102 + 64 * n).toFixed(1)}"/>`;
            }
            return s;
        },
        'cable-gland': () => '<path d="M55 8 V40 M65 8 V40"/><path d="M40 62 C40 44 50 40 60 40 C70 40 80 44 80 62"/><path d="M34 62 H86 V78 H34 Z"/><path stroke-width="2" d="M47 62 V78 M60 62 V78 M73 62 V78"/><path d="M40 78 H80 V98 H40 Z"/><path stroke-width="2" d="M40 84 H80 M40 90 H80"/><path d="M55 98 V114 M65 98 V114"/>',
        'egg-crate-foam': () => {
            let s = '<rect x="10" y="30" width="100" height="70" rx="4"/>';
            for (let r = 0; r < 3; r++) {
                let d = `M14 ${52 + r * 20}`;
                for (let i = 0; i < 6; i++) d += ` q7.65 ${r % 2 ? 14 : -14} 15.3 0`;
                s += `<path stroke-width="2.5" d="${d}"/>`;
            }
            return s;
        },
        'pipe-saddle-clamp': () => '<circle cx="60" cy="66" r="22"/><path d="M10 92 H30 V66 A30 30 0 0 1 90 66 V92 H110"/><circle cx="20" cy="84" r="4"/><circle cx="100" cy="84" r="4"/><path stroke-width="2" d="M6 100 H114"/>',
        'hose-clamp': () => '<circle cx="56" cy="68" r="38"/><circle cx="56" cy="68" r="30"/><circle cx="56" cy="68" r="34" stroke-width="2" stroke-dasharray="2 6"/><rect x="62" y="18" width="34" height="18" rx="3"/><path d="M96 27 H110 M101 22 V32 M106 22 V32"/>',
        'traffic-cone': () => '<path d="M50 18 H70 L92 98 H28 Z"/><path d="M14 98 H106 V108 H14 Z"/><path stroke-width="2.5" d="M43.4 42 H76.6 M40.1 54 H79.9 M36.8 66 H83.2 M33.5 78 H86.5"/>',
        'pallet-strap': () => '<path d="M6 46 C34 30 56 70 84 52 S108 34 114 40"/><path d="M6 62 C34 46 56 86 84 68 S108 50 114 56"/><rect x="50" y="46" width="20" height="32" rx="2"/><path stroke-width="2" d="M50 57 H70 M50 67 H70"/>',
        'bubble-wrap': () => {
            let s = '<rect x="10" y="10" width="100" height="100" rx="6"/>';
            for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
                const x = 26 + c * 23, y = 26 + r * 23;
                s += `<circle cx="${x}" cy="${y}" r="9" stroke-width="2.5"/><path stroke-width="1.5" d="M${x - 5} ${y - 1} a5 5 0 0 1 4 -4"/>`;
            }
            return s;
        },
        'drain-grate': () => {
            let s = '<rect x="14" y="14" width="92" height="92" rx="10"/><rect x="22" y="22" width="76" height="76" rx="6" stroke-width="2"/>';
            for (let i = 0; i < 5; i++) s += `<rect x="${32 + i * 14}" y="30" width="6" height="60" rx="3" stroke-width="2.5"/>`;
            return s;
        },
        'binder-clip': () => '<path d="M28 100 L40 52 H80 L92 100 Z"/><path d="M34 100 H86"/><path stroke-width="2.5" d="M45 52 L36 16 H84 L75 52"/><path stroke-width="2" d="M40 30 H80"/>',
        'paint-roller': () => '<rect x="14" y="16" width="74" height="32" rx="8"/><path stroke-width="1.5" d="M24 22 v20 M34 22 v20 M44 22 v20 M54 22 v20 M64 22 v20 M74 22 v20"/><path d="M88 32 H102 V62 H60 V78"/><rect x="52" y="78" width="16" height="32" rx="6"/>',
        'milk-crate': () => {
            let s = '<path d="M14 44 L34 24 H106 L86 44 Z"/><rect x="14" y="44" width="72" height="62"/><path d="M86 44 L106 24 V86 L86 106"/><rect x="36" y="50" width="28" height="7" rx="3" stroke-width="2"/>';
            for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) s += `<rect x="${20 + c * 16}" y="${64 + r * 13}" width="10" height="8" rx="2" stroke-width="2"/>`;
            return s;
        },
    };
    const art = id => '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ART[id] ? ART[id]() : '') + '</svg>';

    // ---------- the idea card (shared by all six) ----------

    function ideas() { return store.get('ideas', []); }
    function getIdea(id) { return ideas().find(i => i.id == id) || null; }
    function putIdea(idea) {
        const list = ideas();
        const i = list.findIndex(x => x.id == idea.id);
        if (i > -1) list[i] = idea; else list.unshift(idea);
        store.set('ideas', list);
        return idea;
    }
    function addIdea(fields) {
        return putIdea(Object.assign({
            id: uid(), title: '', method: '', source: '', job: '', traits: [],
            brokenRule: null, change: null, sketch: null, check: null, parentId: null, spark: null,
            status: 'new', createdAt: Date.now(),
        }, fields));
    }

    function verbEntries() { return store.get('verbs', []); }

    // ---------- shared components ----------

    let leaveFns = [];
    function leave() {
        leaveFns.forEach(fn => { try { fn(); } catch (e) {} });
        leaveFns = [];
    }

    // Chip input: opts.items is mutated in place. validate(text) returns a message to reject it.
    function chipInput(opts) {
        const el = h(`<div class="chips-input">
            <div class="chip-row" role="list"></div>
            <form class="chip-add"><input type="text" autocomplete="off" autocapitalize="off" enterkeyhint="enter" maxlength="40" aria-label="${esc(opts.label)}"><button class="btn small" type="submit">Add</button></form>
            <p class="msg" aria-live="polite"></p>
        </div>`);
        const row = $('.chip-row', el), input = $('input', el), msg = $('.msg', el);
        function paint() {
            row.innerHTML = opts.items.map((t, i) => `<span class="chip" role="listitem">${esc(t)}<button type="button" class="chip-x" data-i="${i}" aria-label="Remove ${esc(t)}">×</button></span>`).join('');
            const full = opts.max && opts.items.length >= opts.max;
            input.disabled = full;
            input.placeholder = full ? 'That’s ' + opts.max + '. Remove one to add another.' : opts.placeholder;
        }
        row.addEventListener('click', e => {
            const b = e.target.closest('.chip-x');
            if (!b) return;
            opts.items.splice(+b.dataset.i, 1);
            paint();
            opts.onChange();
            input.focus();
        });
        $('form', el).addEventListener('submit', e => {
            e.preventDefault();
            const text = input.value.trim().replace(/\s+/g, ' ');
            if (!text) return;
            if (opts.items.some(x => norm(x) == norm(text))) { msg.textContent = 'Already on the list.'; return; }
            const bad = opts.validate && opts.validate(text);
            if (bad) {
                // the chip appears, shakes, and asks again
                const chip = h(`<span class="chip bad">${esc(text)}</span>`);
                row.append(chip);
                replay(chip, 'shake');
                msg.textContent = bad;
                input.select();
                setTimeout(() => chip.remove(), 1100);
                return;
            }
            msg.textContent = '';
            opts.items.push(text);
            input.value = '';
            paint();
            opts.onChange();
            input.focus();
        });
        paint();
        return el;
    }

    // Timer that can pause. Its state lives in the draft, so a closed tab resumes it. At zero nothing is lost.
    function timer(ctx, holder, name, seconds) {
        const t = holder[name] || (holder[name] = { left: seconds, running: true, over: false, extra: 0 });
        const el = h('<div class="timer"><span class="t-time" role="timer" aria-label="Time left"></span><button type="button" class="btn small t-btn"></button></div>');
        const time = $('.t-time', el), btn = $('.t-btn', el);
        const fmt = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
        let panel = null, last = Date.now(), sinceSave = 0;
        function paint() {
            time.textContent = t.over ? '+' + fmt(t.extra) : fmt(Math.ceil(t.left));
            btn.textContent = t.running ? 'Pause' : 'Resume';
            btn.hidden = !t.over && t.left <= 0;
            el.classList.toggle('paused', !t.running);
        }
        function zero() {
            if (panel) return;
            panel = h(`<div class="zero" role="alert"><p><strong>Time.</strong> Everything is saved.</p>
                <div class="row"><button type="button" class="btn" data-keep>Keep going</button><button type="button" class="btn primary" data-done>Done</button></div></div>`);
            $('[data-keep]', panel).addEventListener('click', () => {
                t.over = true;
                t.running = true;
                panel.remove();
                panel = null;
                ctx.save();
                paint();
            });
            $('[data-done]', panel).addEventListener('click', () => ctx.next());
            ctx.body.prepend(panel);
        }
        btn.addEventListener('click', () => { t.running = !t.running; ctx.save(); paint(); });
        const iv = setInterval(() => {
            const now = Date.now(), dt = (now - last) / 1000;
            last = now;
            if (!t.running) return;
            if (t.over) t.extra += dt;
            else {
                t.left -= dt;
                if (t.left <= 0) { t.left = 0; t.running = false; ctx.save(); zero(); }
            }
            sinceSave += dt;
            if (sinceSave >= 2) { sinceSave = 0; ctx.save(); }
            paint();
        }, 250);
        ctx.onLeave(() => clearInterval(iv));
        paint();
        if (!t.over && t.left <= 0) setTimeout(zero);
        return el;
    }

    // Sketch pad for finger and mouse. Ink on paper in both themes. Saves after every stroke.
    function sketchPad(holder, field, onSave) {
        const el = h(`<div class="sketch">
            <canvas class="pad" role="img" aria-label="Sketch pad. Draw with a finger or mouse."></canvas>
            <div class="row"><button type="button" class="btn small" data-undo>Undo</button><button type="button" class="btn small" data-clear>Clear</button></div>
        </div>`);
        const canvas = $('canvas', el), g = canvas.getContext('2d'), SIZE = 800;
        canvas.width = canvas.height = SIZE;
        let base = null, strokes = [], cur = null;
        function pen() {
            g.strokeStyle = '#111';
            g.lineWidth = 7;
            g.lineCap = g.lineJoin = 'round';
        }
        function redraw() {
            g.fillStyle = '#fff';
            g.fillRect(0, 0, SIZE, SIZE);
            if (base) g.drawImage(base, 0, 0, SIZE, SIZE);
            pen();
            strokes.forEach(s => {
                g.beginPath();
                g.moveTo(s[0][0], s[0][1]);
                s.forEach(p => g.lineTo(p[0], p[1]));
                if (s.length == 1) g.lineTo(s[0][0] + 0.1, s[0][1]);
                g.stroke();
            });
        }
        function point(e) {
            const r = canvas.getBoundingClientRect();
            return [(e.clientX - r.left) * SIZE / r.width, (e.clientY - r.top) * SIZE / r.height];
        }
        function persist() {
            if (!base && !strokes.length) { holder[field] = null; onSave(); return; }
            if (!holder[field]) holder[field] = 'sk-' + uid();
            blobs.put(holder[field], canvas.toDataURL('image/png'));
            onSave();
        }
        canvas.addEventListener('pointerdown', e => {
            e.preventDefault();
            canvas.setPointerCapture(e.pointerId);
            cur = [point(e)];
            strokes.push(cur);
            pen();
            g.beginPath();
            g.moveTo(cur[0][0], cur[0][1]);
            g.lineTo(cur[0][0] + 0.1, cur[0][1]);
            g.stroke();
        });
        canvas.addEventListener('pointermove', e => {
            if (!cur) return;
            const p = point(e), prev = cur[cur.length - 1];
            cur.push(p);
            pen();
            g.beginPath();
            g.moveTo(prev[0], prev[1]);
            g.lineTo(p[0], p[1]);
            g.stroke();
        });
        const end = () => { if (cur) { cur = null; persist(); } };
        canvas.addEventListener('pointerup', end);
        canvas.addEventListener('pointercancel', end);
        $('[data-undo]', el).addEventListener('click', () => { strokes.pop(); redraw(); persist(); });
        $('[data-clear]', el).addEventListener('click', () => { base = null; strokes = []; redraw(); persist(); });
        redraw();
        blobs.get(holder[field]).then(src => {
            if (!src) return;
            const img = new Image();
            img.onload = () => { base = img; redraw(); };
            img.src = src;
        });
        return el;
    }

    function objectCard(obj, opts) {
        opts = opts || {};
        const img = obj.custom ? `<img data-blob="${esc(obj.photo)}" alt="">` : art(obj.id);
        const hidden = opts.hidden ? ' name-hidden' : '';
        return h(`<figure class="obj-card${hidden}${opts.compact ? ' compact' : ''}">
            <div class="obj-img">${img}</div>
            <figcaption class="obj-name"${opts.hidden ? ' aria-hidden="true"' : ''}>${esc(obj.name || 'Your object')}</figcaption>
        </figure>`);
    }

    function ideaTile(i) {
        const img = i.sketch ? `<img data-blob="${esc(i.sketch)}" alt="">` : `<div class="tile-ph">${esc(i.source || methodName(i.method))}</div>`;
        return `<a class="tile" href="#/idea/${esc(i.id)}">${img}<span class="tile-title">${i.starred ? '<span class="star" aria-label="Favorite">★</span> ' : ''}${esc(i.title)}</span>
            <span class="tile-meta">${esc(methodName(i.method))}${i.status != 'new' ? ' · ' + esc(STATUS[i.status]) : ''}</span></a>`;
    }

    function checkList(check) {
        const rows = [
            ['Recognition', check.recognition.got, check.recognition.answer ? 'Answered “' + check.recognition.answer + '”' : ''],
            ['Fit', check.fit.pass, check.fit.why],
            ['Honesty', check.honesty, ''],
            ['Buyer', !!check.buyer, check.buyer || 'Couldn’t name one'],
        ];
        return '<ul class="checks">' + rows.map(r => `<li><span class="mark ${r[1] ? 'pass' : 'fail'}">${r[1] ? '✓' : '✕'}</span>
            <span><strong>${r[0]}</strong>${r[2] ? ' · ' + esc(r[2]) : ''}</span></li>`).join('') + '</ul>';
    }

    // everything on a card, for the card page, the saved screen and the save preview
    function ideaFacts(i) {
        const facts = [];
        if (i.source) facts.push(['Borrowed from', esc(i.source)]);
        if (i.job) facts.push(['New job', esc(i.job)]);
        if (i.category) facts.push(['Category', esc(i.category)]);
        if (i.brokenRule) facts.push(['Broken rule', `<span class="was-rule">${esc(i.brokenRule.original)}</span><br>${esc(i.brokenRule.opposite)}`]);
        if (i.change) facts.push(['One change', esc(i.change.dial) + ' → ' + esc(i.change.setting)]);
        if (i.traits && i.traits.length) facts.push(['Traits', i.traits.map(t => `<span class="chip plain">${esc(t)}</span>`).join('')]);
        if (i.spark) {
            facts.push(['Spark', (i.spark.link ? `<a href="${esc(i.spark.link)}" target="_blank" rel="noopener noreferrer">${esc(i.spark.name)}</a>` : esc(i.spark.name)) +
                (i.spark.insight ? `<br><span class="muted">${esc(i.spark.insight)}</span>` : '')]);
        }
        if (i.note) facts.push(['Notes', esc(i.note)]);
        if (i.parentId) {
            const p = getIdea(i.parentId);
            if (p) facts.push(['Version of', `<a href="#/idea/${esc(p.id)}">${esc(p.title)}</a>`]);
        }
        const kids = i.id ? ideas().filter(x => x.parentId == i.id) : [];
        if (kids.length) facts.push(['Versions', kids.map(k => `<a href="#/idea/${esc(k.id)}">${esc(k.title)}</a>`).join('<br>')]);
        if (i.check) facts.push(['Gut Check', checkList(i.check)]);
        return `${i.sketch ? `<img class="sketch-img" data-blob="${esc(i.sketch)}" alt="Sketch of ${esc(i.title)}">` : ''}
            <dl class="facts">${facts.map(f => `<div><dt>${f[0]}</dt><dd>${f[1]}</dd></div>`).join('')}</dl>`;
    }

    // ---------- sparks: random inspiration from the "sparks" tab of the ++Ideas sheet ----------

    const SPARKS_CSV = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQ_-BynalYhVxbIO2el50eN3TjHNZ9ZS0TRWbgYvkUSd15r8YZcNFhtBzQAzb5UUwGLZNspx9b6zDRd/pub?gid=1459670298&single=true&output=csv';

    // sheet columns: A "Name – gloss", links, description, mechanisms (the insight), classification
    let sparksPromise = null;
    function loadSparks() {
        if (!sparksPromise) {
            sparksPromise = window.SiteKit.sheet(SPARKS_CSV).then(rows => rows.filter(r => r.A).map(r => ({
                name: r.A.split(' – ')[0].trim(),
                description: r.description,
                insight: r.mechanisms,
                category: r.classification,
                link: r.links,
            })));
            sparksPromise.catch(() => { sparksPromise = null; });
        }
        return sparksPromise;
    }

    // deal every spark once before any repeats
    let sparksSeen = [];
    function nextSpark(list, current) {
        let pool = list.filter(s => !sparksSeen.includes(s.name) && (!current || s.name != current.name));
        if (!pool.length) { sparksSeen = []; pool = list.filter(s => !current || s.name != current.name); }
        const s = pick(pool.length ? pool : list);
        sparksSeen.push(s.name);
        return s;
    }

    // opts: label() names the current idea, attached() is its spark (or null), combine(spark|null) sets it
    function inspire(opts) {
        const dlg = h(`<dialog class="spark-sheet" aria-label="Inspiration">
            <div class="spark-body"><p class="sub">Loading sparks…</p></div>
            <div class="row"><button type="button" class="btn primary" data-combine hidden></button>
                <button type="button" class="btn" data-riff hidden>Riff on this</button>
                <button type="button" class="btn" data-another hidden>Another</button>
                <button type="button" class="btn ghost" data-close>Close</button></div>
            <div class="riff" aria-live="polite"></div>
        </dialog>`);
        const body = $('.spark-body', dlg), combineBtn = $('[data-combine]', dlg), anotherBtn = $('[data-another]', dlg);
        const riffBtn = $('[data-riff]', dlg), riffEl = $('.riff', dlg);
        let riffs = [];
        let list = [], shown = opts.attached();
        function paint() {
            const label = opts.label();
            const on = opts.attached() && opts.attached().name == shown.name;
            body.innerHTML = `<p class="section-label">Spark${shown.category ? ' · ' + esc(shown.category) : ''}</p>
                <div class="spark-card">
                    <h2>${esc(shown.name)}</h2>
                    ${shown.insight ? `<p class="spark-insight">${esc(shown.insight)}</p>` : ''}
                    ${shown.description ? `<p class="sub">${esc(shown.description)}</p>` : ''}
                    ${shown.link ? `<a href="${esc(shown.link)}" target="_blank" rel="noopener noreferrer">Where it came from ↗</a>` : ''}
                </div>
                <p class="spark-prompt">What if <strong>${esc(label || 'your idea')}</strong> borrowed this?</p>`;
            replay($('.spark-card', body), 'reveal');
            combineBtn.hidden = false;
            combineBtn.textContent = on ? 'Remove from this idea' : 'Combine with this idea';
            anotherBtn.hidden = list.length < 2;
            riffBtn.hidden = false;
            riffs = [];
            riffEl.innerHTML = '';
        }
        // Claude (through the Lab's Apps Script) turns idea + spark into three concepts
        riffBtn.addEventListener('click', () => {
            if (riffBtn.getAttribute('aria-disabled') == 'true') return;
            const spark = shown;
            riffBtn.setAttribute('aria-disabled', 'true');
            riffEl.innerHTML = '<p class="sub">Riffing… this takes a few seconds.</p>';
            labApi({
                action: 'ideate',
                idea: { label: opts.label(), context: opts.context ? opts.context() : '' },
                spark: { name: spark.name, insight: spark.insight, description: spark.description },
            }).then(data => {
                if (spark !== shown) return;
                if (!data) { riffEl.innerHTML = ''; return; }
                riffs = data.concepts || [];
                riffEl.innerHTML = `<p class="section-label">Three riffs</p>` + riffs.map((c, n) => `<div class="riff-card">
                    <strong>${esc(c.name)}</strong><p>${esc(c.pitch)}</p><p class="sub">${esc(c.how)}</p><p class="sub">Buyer: ${esc(c.buyer)}</p>
                    <div class="row"><button type="button" class="btn small" data-star-riff="${n}" aria-pressed="false">☆ + Favorite</button>
                    <button type="button" class="btn small" data-keep="${n}">Save and open</button></div></div>`).join('');
                riffEl.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
            }).catch(err => {
                if (spark === shown) riffEl.innerHTML = `<p class="empty">Couldn’t riff: ${esc(err.message)}</p>`;
            }).finally(() => riffBtn.removeAttribute('aria-disabled'));
        });
        // a riff becomes an idea once, whether it's starred, opened, or both
        function riffIdea(n) {
            const c = riffs[n];
            if (!c.savedId || !getIdea(c.savedId)) {
                c.savedId = addIdea({
                    title: c.name.slice(0, 60), method: 'riff', source: opts.label(), job: c.pitch,
                    note: c.how + '\nBuyer: ' + c.buyer, spark: shown, parentId: opts.parentId || null,
                }).id;
            }
            return getIdea(c.savedId);
        }
        riffEl.addEventListener('click', e => {
            const star = e.target.closest('[data-star-riff]');
            if (star) {
                const idea = riffIdea(+star.dataset.starRiff);
                idea.starred = !idea.starred;
                putIdea(idea);
                star.setAttribute('aria-pressed', idea.starred);
                star.textContent = idea.starred ? '★ Favorite' : '☆ + Favorite';
                toast(idea.starred ? 'Added to Favs and saved to your ideas.' : 'Removed from Favs. It’s still in your ideas.');
                return;
            }
            const b = e.target.closest('[data-keep]');
            if (!b) return;
            const idea = riffIdea(+b.dataset.keep);
            dlg.close();
            location.hash = '#/saved/' + idea.id;
        });
        combineBtn.addEventListener('click', () => {
            const on = opts.attached() && opts.attached().name == shown.name;
            opts.combine(on ? null : shown);
            toast(on ? 'Spark removed.' : 'Combined. The spark is saved on the card.');
            dlg.close();
        });
        anotherBtn.addEventListener('click', () => { shown = nextSpark(list, shown); paint(); });
        $('[data-close]', dlg).addEventListener('click', () => dlg.close());
        dlg.addEventListener('close', () => dlg.remove());
        document.body.append(dlg);
        dlg.showModal();
        loadSparks().then(sparks => {
            list = sparks;
            if (!list.length) { body.innerHTML = '<p class="empty">The sparks tab is empty.</p>'; return; }
            // reopening shows the spark already combined, so it can be removed or swapped
            if (!shown) shown = nextSpark(list, null);
            paint();
        }).catch(() => {
            body.innerHTML = '<p class="empty">Couldn’t load the sparks sheet. Check the connection and try again.</p>';
        });
    }

    const inspireButton = () => '<button type="button" class="btn small ghost spark-btn" data-inspire><span><span class="wide">Get inspiration</span><span class="narrow">Inspire</span></span></button>';

    // the combined spark, shown while working so the idea can borrow from it
    function sparkNote(spark) {
        return `<p class="spark-note"><strong>${esc(spark.name)}</strong>${spark.insight ? ' · ' + esc(spark.insight) : ''}</p>`;
    }

    // whatever the current draft is about, for "What if ___ borrowed this?"
    function draftLabel(s) {
        const job = s.jobs && s.pick && s.jobs[s.pick] ? s.jobs[s.pick].text : '';
        const base = s.base ? (baseInfo(s.base) || {}).title : '';
        const collision = s.verb && s.category ? 'a ' + s.category + ' that ' + s.verb : '';
        return [s.title, job, s.job, base, collision, s.object && s.object.name, s.product].map(x => String(x || '').trim()).find(Boolean) || '';
    }

    // ---------- send to The Lab: append an idea to the ++Ideas sheet ----------

    // same published sheet and Apps Script web app as /thelab (see thelab/apps-script.gs)
    const LAB_CSV = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQ_-BynalYhVxbIO2el50eN3TjHNZ9ZS0TRWbgYvkUSd15r8YZcNFhtBzQAzb5UUwGLZNspx9b6zDRd/pub?output=csv';
    const LAB_API = 'https://script.google.com/macros/s/AKfycbzCxAhPcihSZ18iT7m0I9bbw9qVo_MsUt4EXC1MgWEkGYRx569JCMzjZ7554nrqURQXDg/exec';
    const embedded = () => document.documentElement.classList.contains('embed') && window.parent !== window;

    // the Lab keeps its passcode in sessionStorage 'sheetSecret', which this page shares
    function labSecret() {
        let secret = null;
        try { secret = sessionStorage.getItem('sheetSecret'); } catch (e) {}
        if (!secret) {
            secret = prompt('Passcode for The Lab sheet');
            if (secret) { try { sessionStorage.setItem('sheetSecret', secret); } catch (e) {} }
        }
        return secret;
    }

    // POST to the Lab's Apps Script. Resolves to its JSON reply, or null if no passcode was given.
    function labApi(payload) {
        const secret = labSecret();
        if (!secret) return Promise.resolve(null);
        // text/plain avoids a CORS preflight, which Apps Script can't answer
        return fetch(LAB_API, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(Object.assign({ secret }, payload)),
        }).then(r => r.json()).then(data => {
            if (data.error == 'unauthorized') { try { sessionStorage.removeItem('sheetSecret'); } catch (err) {} }
            if (!data.ok) {
                const known = {
                    unauthorized: 'Wrong passcode.',
                    duplicate: 'That idea is already in the sheet.',
                    'unknown action': 'The Apps Script needs updating. Paste in thelab/apps-script.gs and redeploy.',
                    'missing id': 'The Apps Script needs updating. Paste in thelab/apps-script.gs and redeploy.',
                    'no api key': 'Add ANTHROPIC_API_KEY in the Apps Script’s Script Properties.',
                };
                throw new Error(known[data.error] || data.error || 'Unknown error');
            }
            return data;
        });
    }

    // the card, rewritten in the sheet's columns: A "Name – gloss", description, classification, mechanisms, links
    function labFields(i) {
        const gloss = i.job && norm(i.job) != norm(i.title) ? ' – ' + i.job : '';
        const parts = [];
        if (i.source) parts.push('Borrowed from ' + i.source + '.');
        if (i.brokenRule) parts.push('Breaks the rule “' + i.brokenRule.original + '” → ' + i.brokenRule.opposite);
        if (i.change) parts.push('One change: ' + i.change.dial + ' → ' + i.change.setting + '.');
        if (i.traits && i.traits.length) parts.push('Traits: ' + i.traits.join(', ') + '.');
        if (i.spark) parts.push('Spark: ' + i.spark.name + (i.spark.insight ? ' — ' + i.spark.insight : ''));
        if (i.note) parts.push(i.note.replace(/\s*\n\s*/g, ' / '));
        return {
            A: (i.title + gloss).slice(0, 160),
            description: parts.join(' '),
            classification: 'product',
            mechanisms: '',
            links: (i.spark && i.spark.link) || '',
        };
    }

    function sendToLab(i, onSent) {
        const f = labFields(i);
        const dlg = h(`<dialog class="spark-sheet lab-send" aria-label="Send to The Lab">
            <form method="dialog">
                <p class="section-label">Send to The Lab</p>
                <label class="label" for="lab-a">Idea</label>
                <input type="text" id="lab-a" name="A" maxlength="160" autocomplete="off" required>
                <label class="label" for="lab-d">Description</label>
                <textarea id="lab-d" name="description" maxlength="1000"></textarea>
                <label class="label" for="lab-c">Category</label>
                <input type="text" id="lab-c" name="classification" list="lab-cats" autocomplete="off">
                <label class="label" for="lab-m">Mechanisms <span class="muted">(join several with “ + ”)</span></label>
                <input type="text" id="lab-m" name="mechanisms" list="lab-mechs" autocomplete="off">
                <label class="label" for="lab-l">Link <span class="muted">(optional)</span></label>
                <input type="text" id="lab-l" name="links" inputmode="url" autocomplete="off">
                <p class="msg" aria-live="polite"></p>
                <div class="row"><button type="submit" class="btn primary" value="send">Save to sheet</button>
                    <button type="button" class="btn ghost" data-close>Cancel</button></div>
                <datalist id="lab-cats"></datalist><datalist id="lab-mechs"></datalist>
            </form>
        </dialog>`);
        const form = $('form', dlg), msg = $('.msg', dlg), submit = $('[type="submit"]', dlg);
        Object.keys(f).forEach(k => { form.elements[k].value = f[k]; });
        $('[data-close]', dlg).addEventListener('click', () => dlg.close());
        dlg.addEventListener('close', () => dlg.remove());
        document.body.append(dlg);
        dlg.showModal();

        // the sheet's own categories and mechanisms for the suggestions, and its ideas for the duplicate check
        let existing = [];
        window.SiteKit.sheet(LAB_CSV).then(rows => {
            existing = rows.map(r => norm(r.A));
            const cats = new Set(), mechs = {};
            rows.forEach(r => {
                if (r.classification) cats.add(r.classification);
                (r.mechanisms || '').split(' + ').map(m => m.trim()).filter(Boolean).forEach(m => { mechs[m] = (mechs[m] || 0) + 1; });
            });
            $('#lab-cats', dlg).innerHTML = [...cats].sort().map(c => `<option value="${esc(c)}">`).join('');
            $('#lab-mechs', dlg).innerHTML = Object.keys(mechs).sort((a, b) => mechs[b] - mechs[a]).map(m => `<option value="${esc(m)}">`).join('');
        }).catch(() => {});

        form.addEventListener('submit', e => {
            e.preventDefault();
            if (submit.getAttribute('aria-disabled') == 'true') return;
            const fields = {};
            Object.keys(f).forEach(k => { fields[k] = form.elements[k].value.trim(); });
            if (!fields.A) { msg.textContent = 'Give it a name.'; return; }
            // the Lab finds rows by column A, so it has to be unique
            if (existing.includes(norm(fields.A))) { msg.textContent = 'That idea is already in the sheet. Change the name.'; replay(msg, 'shake'); return; }
            submit.setAttribute('aria-disabled', 'true');
            msg.textContent = 'Saving…';
            labApi({ action: 'add', idea: fields }).then(data => {
                if (!data) { msg.textContent = ''; submit.removeAttribute('aria-disabled'); return; }
                i.lab = { name: fields.A, row: data.row || null, at: Date.now() };
                putIdea(i);
                if (embedded()) window.parent.postMessage({ type: 'invent:added', fields, row: data.row || null }, location.origin);
                dlg.close();
                toast('Added to The Lab.');
                onSent();
            }).catch(err => {
                msg.textContent = 'Couldn’t save: ' + err.message;
                submit.removeAttribute('aria-disabled');
            });
        });
    }

    // a line of what the draft has so far, so Claude riffs on this idea rather than the label alone
    function draftContext(s, def) {
        const parts = ['Made with the ' + def.name + ' exercise.'];
        if (s.object && s.object.name) parts.push('Object: ' + s.object.name + '.');
        if (s.traits && s.traits.length) parts.push('Traits: ' + s.traits.join(', ') + '.');
        if (s.product) parts.push('Product: ' + s.product + '.');
        if (s.verb && s.category) parts.push('Verb + category: ' + s.verb + ' + ' + s.category + '.');
        if (s.source) parts.push('Borrowed from: ' + s.source + '.');
        if (s.ideas) parts.push(s.ideas.filter(t => t && t.trim()).map(t => 'Idea so far: ' + t.trim()).join(' '));
        if (s.note) parts.push('Notes: ' + s.note);
        return parts.join(' ').slice(0, 1500);
    }

    // ---------- flow engine: one question per screen, every step saved ----------

    function flow(def, opts) {
        opts = opts || {};
        const key = 'draft.' + def.key;
        let state = opts.fresh ? null : store.get(key, null);
        if (!state) { state = def.init(opts); store.set(key, state); }
        let nextBtn, hint;
        const ctx = {
            save() { store.set(key, state); },
            done() { store.del(key); },
            refresh,
            next,
            render,
            onLeave(fn) { leaveFns.push(fn); },
        };
        const step = () => def.steps[Math.min(state.step, def.steps.length - 1)];

        function render() {
            leave();
            document.body.classList.add('in-flow');
            const s = step();
            const q = typeof s.q == 'function' ? s.q(state) : s.q;
            const el = h(`<section class="screen">
                <div class="top"><a class="quit" href="${def.home || '#/'}" aria-label="Leave. Your progress is saved.">←</a>
                    <span class="progress">${esc(def.name)} · ${state.step + 1} of ${def.steps.length}</span><span class="top-slot"></span></div>
                <h1 class="q" tabindex="-1">${esc(q)}</h1>
                <div class="body"></div>
                <div class="bar"><p class="bar-hint" aria-live="polite"></p>
                    <div class="bar-row"><button type="button" class="btn ghost" data-back>Back</button><button type="button" class="btn primary" data-next></button></div></div>
            </section>`);
            ctx.top = $('.top-slot', el);
            ctx.body = $('.body', el);
            // flows that end in a saved idea can pull in a spark at any step
            if (def.steps.some(x => x.saves)) {
                const btn = h(inspireButton());
                const note = () => {
                    const old = $('.spark-note', el);
                    if (old) old.remove();
                    btn.setAttribute('aria-pressed', !!state.spark);
                    if (state.spark) $('h1', el).after(h(sparkNote(state.spark)));
                };
                btn.addEventListener('click', () => inspire({
                    label: () => draftLabel(state),
                    context: () => draftContext(state, def),
                    attached: () => state.spark || null,
                    combine(spark) { state.spark = spark; ctx.save(); note(); },
                }));
                ctx.top.before(btn);
                note();
            }
            nextBtn = $('[data-next]', el);
            hint = $('.bar-hint', el);
            nextBtn.textContent = s.next || 'Next';
            nextBtn.addEventListener('click', next);
            $('[data-back]', el).addEventListener('click', back);
            $('#app').replaceChildren(el);
            s.render(state, ctx.body, ctx);
            refresh();
            hydrate(el);
            window.scrollTo(0, 0);
            $('h1', el).focus({ preventScroll: true });
        }
        function refresh() {
            const s = step();
            const ok = s.ok ? s.ok(state) : true;
            nextBtn.setAttribute('aria-disabled', ok !== true);
            hint.textContent = ok === true ? '' : ok;
            if (s.hideNext) nextBtn.hidden = s.hideNext(state);
        }
        function next() {
            const s = step();
            const ok = s.ok ? s.ok(state) : true;
            if (ok !== true) { hint.textContent = ok; replay(hint, 'shake'); return; }
            if (s.onNext && s.onNext(state, ctx) === false) return;
            state.step++;
            ctx.save();
            render();
        }
        function back() {
            if (state.step == 0 || (def.firstStep && state.step <= def.firstStep(state))) { location.hash = def.home || '#/'; return; }
            state.step--;
            ctx.save();
            render();
        }
        render();
    }

    // shared steps

    function sketchStep(q, opts) {
        return {
            q,
            next: 'Done',
            render(state, body, ctx) {
                if (opts.seconds) ctx.top.append(timer(ctx, state.timers || (state.timers = {}), 'sketch', opts.seconds));
                const context = opts.context(state);
                if (context) body.append(h(`<p class="context">${esc(context)}</p>`));
                body.append(sketchPad(state, 'sketch', () => ctx.save()));
                body.append(h('<label class="label" for="note">Or say it in words <span class="muted">(optional)</span></label>'));
                const note = h('<textarea id="note" maxlength="400"></textarea>');
                note.value = state.note || '';
                note.addEventListener('input', () => { state.note = note.value; ctx.save(); });
                body.append(note);
            },
        };
    }

    function saveStep(build, defaultTitle) {
        return {
            q: 'Name it.',
            next: 'Save idea',
            saves: true,
            render(state, body, ctx) {
                if (state.title == null) { state.title = (defaultTitle(state) || '').slice(0, 60); ctx.save(); }
                const field = h(`<div><label class="label" for="title">Title</label>
                    <input type="text" id="title" maxlength="60" autocomplete="off"><span class="count"></span></div>`);
                const input = $('input', field), count = $('.count', field);
                input.value = state.title;
                const paint = () => { count.textContent = input.value.length + ' / 60'; };
                input.addEventListener('input', () => { state.title = input.value; paint(); ctx.save(); ctx.refresh(); });
                paint();
                body.append(field, h(`<div>${ideaFacts(Object.assign({}, build(state), { spark: state.spark || null }))}</div>`));
            },
            ok: s => (s.title || '').trim() ? true : 'Give it a title',
            onNext(state, ctx) {
                const idea = addIdea(Object.assign(build(state), { title: state.title.trim().slice(0, 60), spark: state.spark || null }));
                ctx.done();
                location.hash = '#/saved/' + idea.id;
                return false;
            },
        };
    }

    function pickIdeaStep(q, field) {
        return {
            q,
            render(state, body, ctx) {
                const list = ideas().filter(i => field != 'base' || i.status != 'dropped');
                const selected = id => field == 'base' ? state.base && state.base.type == 'idea' && state.base.id == id : state[field] == id;
                if (list.length) {
                    body.append(h(`<div class="options">${list.map(i => `<button type="button" class="option" data-id="${esc(i.id)}" aria-pressed="${selected(i.id)}">
                        ${i.sketch ? `<img class="thumb" data-blob="${esc(i.sketch)}" alt="">` : ''}
                        <span>${esc(i.title)}<small>${esc(methodName(i.method))}${i.status != 'new' ? ' · ' + esc(STATUS[i.status]) : ''}</small></span></button>`).join('')}</div>`));
                } else if (field != 'base') {
                    body.append(h('<p class="empty">No saved ideas yet. Make one first, then test it here.</p>'));
                    body.append(h('<p><a class="btn" href="#/">Pick a method</a></p>'));
                }
                if (field == 'base') {
                    body.append(h('<h2 class="h2">Or an object</h2>'));
                    body.append(h(`<div class="option-grid">${OBJECTS.map(o => `<button type="button" class="option" data-object="${o.id}" aria-pressed="${!!(state.base && state.base.type == 'object' && state.base.id == o.id)}">
                        <span class="thumb">${art(o.id)}</span><span>${esc(o.name)}</span></button>`).join('')}</div>`));
                }
                body.addEventListener('click', e => {
                    const b = e.target.closest('.option');
                    if (!b) return;
                    if (field == 'base') state.base = b.dataset.object ? { type: 'object', id: b.dataset.object } : { type: 'idea', id: b.dataset.id };
                    else state[field] = b.dataset.id;
                    $$('.option', body).forEach(x => x.setAttribute('aria-pressed', x == b));
                    ctx.save();
                    ctx.refresh();
                });
            },
            ok: s => (field == 'base' ? s.base : s[field]) ? true : 'Pick one',
        };
    }

    // ---------- 1. Hidden Object ----------

    function deal(current) {
        const others = OBJECTS.filter(o => !current || o.id != current.id);
        const o = pick(others);
        return { id: o.id, name: o.name };
    }

    const HIDDEN = {
        key: 'hidden',
        name: 'Hidden Object',
        init: () => ({ step: 0, object: deal(null), traits: [], jobs: Object.fromEntries(SLOTS.map(s => [s, { trait: null, text: '' }])), pick: null, sketch: null, note: '', title: null }),
        steps: [
            {
                q: s => s.object.custom ? 'What is it called?' : 'Keep this one?',
                next: 'Keep',
                render(state, body, ctx) {
                    body.append(objectCard(state.object));
                    if (state.object.custom) {
                        const name = h('<div><label class="label" for="objName">Its name</label><input type="text" id="objName" maxlength="40" autocomplete="off" placeholder="What it’s sold as"></div>');
                        $('input', name).value = state.object.name || '';
                        $('input', name).addEventListener('input', e => { state.object.name = e.target.value; ctx.save(); ctx.refresh(); });
                        body.append(name);
                    }
                    const row = h(`<div class="row"><button type="button" class="btn" data-redeal>Redeal</button>
                        <label class="btn">Upload your own<input type="file" accept="image/*" hidden></label></div>`);
                    $('[data-redeal]', row).addEventListener('click', () => {
                        state.object = deal(state.object.custom ? null : state.object);
                        ctx.save();
                        ctx.render();
                    });
                    $('input', row).addEventListener('change', e => {
                        const file = e.target.files[0];
                        if (!file) return;
                        readImage(file).then(src => {
                            const key = 'ph-' + uid();
                            blobs.put(key, src);
                            state.object = { custom: true, name: '', photo: key };
                            ctx.save();
                            ctx.render();
                        }).catch(() => toast('That file isn’t a photo.'));
                    });
                    body.append(row);
                },
                ok: s => s.object.custom && !(s.object.name || '').trim() ? 'Name it, so we can hide the name' : true,
            },
            {
                q: 'Now forget what it’s called.',
                next: 'Start listing',
                render(state, body) {
                    const card = objectCard(state.object);
                    body.append(card, h('<p class="sub">The name tells you what it’s for. The photo doesn’t. Look at its shape, material and how it moves.</p>'));
                    // blur the name in front of them, so they see it go
                    requestAnimationFrame(() => requestAnimationFrame(() => {
                        card.classList.add('name-hidden');
                        $('.obj-name', card).setAttribute('aria-hidden', 'true');
                    }));
                },
            },
            {
                q: 'What does it do?',
                render(state, body, ctx) {
                    body.append(objectCard(state.object, { hidden: true, compact: true }));
                    body.append(h('<p class="sub">Short answers, one at a time. Up to 10.</p>'));
                    body.append(chipInput({
                        items: state.traits,
                        max: 10,
                        label: 'Add a trait',
                        placeholder: 'It…',
                        validate: t => mentions(t, state.object.name) ? 'That’s its name. What does it do?' : null,
                        onChange() { ctx.save(); ctx.refresh(); },
                    }));
                },
                ok: s => s.traits.length >= 5 ? true : 'Add ' + (5 - s.traits.length) + ' more',
            },
            {
                q: 'Give it a new job.',
                render(state, body, ctx) {
                    body.append(h('<p class="sub">Drag a trait into a slot, or tap a trait and then a slot. Write one idea for it.</p>'));
                    const tray = h('<div class="tray" role="group" aria-label="Traits"></div>');
                    const slots = h('<div class="slots"></div>');
                    body.append(tray, slots);
                    let selected = null, dragged = false;
                    function paint() {
                        tray.innerHTML = state.traits.map(t => `<button type="button" class="chip trait" data-trait="${esc(t)}" aria-pressed="${selected == t}">${esc(t)}</button>`).join('');
                        slots.innerHTML = SLOTS.map(name => {
                            const j = state.jobs[name];
                            const label = selected ? `Put “${selected}” in ${name}` : j.trait ? `${name}: ${j.trait}. Tap to empty` : `${name}, empty`;
                            return `<div class="slot${j.trait ? ' filled' : ''}" data-slot="${name}">
                                <button type="button" class="slot-drop" aria-label="${esc(label)}"><span class="slot-name">${name}</span>
                                    ${j.trait ? `<span class="chip">${esc(j.trait)}</span>` : `<span class="slot-empty">${selected ? 'Tap to place it here' : 'Empty'}</span>`}</button>
                                <input type="text" data-idea="${name}" maxlength="140" autocomplete="off" aria-label="${name} idea" placeholder="${j.trait ? esc(name + ' that ' + j.trait + '…') : 'One idea'}" value="${esc(j.text)}">
                            </div>`;
                        }).join('');
                    }
                    function assign(slot, trait) {
                        state.jobs[slot].trait = trait;
                        selected = null;
                        ctx.save();
                        paint();
                        ctx.refresh();
                        const input = $(`[data-idea="${slot}"]`, slots);
                        if (input && !input.value) input.focus();
                    }
                    tray.addEventListener('click', e => {
                        const chip = e.target.closest('[data-trait]');
                        if (!chip || dragged) return;
                        selected = selected == chip.dataset.trait ? null : chip.dataset.trait;
                        paint();
                        const again = $(`[data-trait="${CSS.escape(chip.dataset.trait)}"]`, tray);
                        if (again) again.focus();
                    });
                    slots.addEventListener('click', e => {
                        const drop = e.target.closest('.slot-drop');
                        if (!drop) return;
                        const slot = drop.closest('.slot').dataset.slot;
                        if (selected) assign(slot, selected);
                        else if (state.jobs[slot].trait) { state.jobs[slot].trait = null; ctx.save(); paint(); ctx.refresh(); }
                    });
                    slots.addEventListener('input', e => {
                        const slot = e.target.dataset.idea;
                        if (!slot) return;
                        state.jobs[slot].text = e.target.value;
                        ctx.save();
                        ctx.refresh();
                    });
                    // pointer drag (finger or mouse); a tap without movement falls through to the click above
                    tray.addEventListener('pointerdown', e => {
                        const chip = e.target.closest('[data-trait]');
                        if (!chip || e.button > 0) return;
                        const start = { x: e.clientX, y: e.clientY }, id = e.pointerId;
                        let ghost = null, last = null, scroller = 0;
                        dragged = false;
                        // scroll the page while a dragged chip is held near the top or bottom edge
                        const edgeScroll = () => {
                            const edge = 70, y = last.clientY, h = window.innerHeight;
                            const dy = y > h - edge ? 12 : y < edge ? -12 : 0;
                            if (dy) { window.scrollBy(0, dy); $$('.slot', slots).forEach(s => s.classList.toggle('over', s == over(last))); }
                        };
                        const over = ev => {
                            const at = document.elementFromPoint(ev.clientX, ev.clientY);
                            return at && at.closest('.slot');
                        };
                        function move(ev) {
                            if (ev.pointerId != id) return;
                            if (!ghost && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 8) {
                                ghost = chip.cloneNode(true);
                                ghost.classList.add('drag-ghost');
                                document.body.append(ghost);
                                chip.classList.add('dragging');
                                dragged = true;
                            }
                            if (!ghost) return;
                            last = { clientX: ev.clientX, clientY: ev.clientY };
                            if (!scroller) scroller = setInterval(edgeScroll, 16);
                            ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px) translate(-50%, -50%)`;
                            const target = over(ev);
                            $$('.slot', slots).forEach(s => s.classList.toggle('over', s == target));
                        }
                        function up(ev) {
                            if (ev.pointerId != id) return;
                            window.removeEventListener('pointermove', move);
                            window.removeEventListener('pointerup', up);
                            window.removeEventListener('pointercancel', up);
                            clearInterval(scroller);
                            scroller = 0;
                            if (!ghost) return;
                            ghost.remove();
                            chip.classList.remove('dragging');
                            const target = ev.type == 'pointerup' && over(ev);
                            $$('.slot', slots).forEach(s => s.classList.remove('over'));
                            if (target) assign(target.dataset.slot, chip.dataset.trait);
                            setTimeout(() => { dragged = false; }, 0);
                        }
                        window.addEventListener('pointermove', move);
                        window.addEventListener('pointerup', up);
                        window.addEventListener('pointercancel', up);
                    });
                    paint();
                },
                ok: s => SLOTS.some(n => s.jobs[n].trait && s.jobs[n].text.trim()) ? true : 'Put a trait in a slot and write one idea',
            },
            {
                q: 'Which one will you sketch?',
                render(state, body, ctx) {
                    const written = SLOTS.filter(n => state.jobs[n].trait && state.jobs[n].text.trim());
                    if (written.length == 1 && !state.pick) { state.pick = written[0]; ctx.save(); }
                    body.append(h(`<div class="options">${written.map(n => `<button type="button" class="option" data-pick="${n}" aria-pressed="${state.pick == n}">
                        <span>${esc(state.jobs[n].text)}<small>${n} · ${esc(state.jobs[n].trait)}</small></span></button>`).join('')}</div>`));
                    body.addEventListener('click', e => {
                        const b = e.target.closest('[data-pick]');
                        if (!b) return;
                        state.pick = b.dataset.pick;
                        $$('[data-pick]', body).forEach(x => x.setAttribute('aria-pressed', x == b));
                        ctx.save();
                        ctx.refresh();
                    });
                },
                ok: s => s.pick && s.jobs[s.pick].text.trim() ? true : 'Pick one',
            },
            sketchStep('Sketch it. 60 seconds.', {
                seconds: 60,
                context: s => s.jobs[s.pick].text,
            }),
            saveStep(s => ({
                method: 'hidden',
                source: s.object.name,
                job: s.jobs[s.pick].text.trim(),
                category: s.pick,
                traits: s.traits.slice(),
                sketch: s.sketch,
                note: (s.note || '').trim(),
            }), s => s.jobs[s.pick].text.trim()),
        ],
    };

    // ---------- 2. Broken Rule ----------

    // hints come from the person's Verb Library first, then the starter verbs
    function hintVerbs() {
        const mine = [...new Set(verbEntries().map(e => e.verb))];
        return mine.concat(VERBS.filter(v => !mine.includes(v)));
    }

    const BROKEN = {
        key: 'broken',
        name: 'Broken Rule',
        init: () => ({ step: 0, product: '', job: '', rules: [], broken: -1, opposites: {}, sources: [], matches: {}, source: '', sketch: null, note: '', title: null, hint: 0 }),
        steps: [
            {
                q: 'Pick a normal product.',
                render(state, body, ctx) {
                    const names = Object.keys(RULES);
                    const custom = state.product && !RULES[state.product];
                    body.append(h(`<div class="options">${names.map(n => `<button type="button" class="option" data-product="${n}" aria-pressed="${state.product == n}">${n}</button>`).join('')}</div>`));
                    const own = h('<div><label class="label" for="own">Or type your own</label><input type="text" id="own" maxlength="40" autocomplete="off" placeholder="A product everyone knows"></div>');
                    if (custom) $('input', own).value = state.product;
                    body.append(own);
                    const choose = product => {
                        if (product != state.product) {
                            state.product = product;
                            state.rules = RULES[product] ? RULES[product].slice() : [];
                            state.broken = -1;
                            state.opposites = {};
                        }
                        ctx.save();
                        ctx.refresh();
                    };
                    body.addEventListener('click', e => {
                        const b = e.target.closest('[data-product]');
                        if (!b) return;
                        $('input', own).value = '';
                        $$('[data-product]', body).forEach(x => x.setAttribute('aria-pressed', x == b));
                        choose(b.dataset.product);
                    });
                    $('input', own).addEventListener('input', e => {
                        $$('[data-product]', body).forEach(x => x.setAttribute('aria-pressed', 'false'));
                        choose(e.target.value.trim());
                    });
                },
                ok: s => s.product ? true : 'Pick one or type your own',
            },
            {
                q: 'What is its job?',
                render(state, body, ctx) {
                    body.append(h(`<p class="sub">One sentence, without the word “${esc(state.product.toLowerCase())}”.</p>`));
                    const input = h('<textarea id="job" maxlength="200" aria-label="Its job"></textarea>');
                    if (state.product == 'Lamp') input.placeholder = 'Make light, soften it, hold it in place.';
                    input.value = state.job;
                    const msg = h('<p class="msg" aria-live="polite"></p>');
                    input.addEventListener('input', () => {
                        state.job = input.value;
                        const named = mentions(state.job, state.product);
                        if (named && !msg.textContent) replay(input, 'shake');
                        msg.textContent = named ? 'Say what it does, not what it is.' : '';
                        ctx.save();
                        ctx.refresh();
                    });
                    body.append(input, msg);
                },
                ok: s => !s.job.trim() ? 'Write one sentence' : mentions(s.job, s.product) ? 'Leave the product name out' : true,
            },
            {
                q: 'What does everyone assume about it?',
                render(state, body, ctx) {
                    body.append(h('<p class="sub">Edit these, or add your own.</p>'));
                    const list = h('<div class="tiles"></div>');
                    const paint = () => {
                        list.innerHTML = state.rules.map((r, i) => `<div class="rule-edit"><input type="text" data-rule="${i}" maxlength="80" autocomplete="off" value="${esc(r)}" aria-label="Rule ${i + 1}" placeholder="It…">
                            <button type="button" class="btn small ghost" data-remove="${i}" aria-label="Remove rule ${i + 1}">×</button></div>`).join('');
                    };
                    list.addEventListener('input', e => {
                        const i = e.target.dataset.rule;
                        if (i == null) return;
                        state.rules[i] = e.target.value;
                        ctx.save();
                        ctx.refresh();
                    });
                    list.addEventListener('click', e => {
                        const b = e.target.closest('[data-remove]');
                        if (!b) return;
                        const i = +b.dataset.remove;
                        state.rules.splice(i, 1);
                        state.broken = -1;
                        state.opposites = {};
                        ctx.save();
                        paint();
                        ctx.refresh();
                    });
                    const add = h('<button type="button" class="btn" style="margin-top:10px">Add a rule</button>');
                    add.addEventListener('click', () => {
                        state.rules.push('');
                        ctx.save();
                        paint();
                        $$('input', list).pop().focus();
                        ctx.refresh();
                    });
                    if (!state.rules.length) state.rules.push('');
                    paint();
                    body.append(list, add);
                },
                ok: s => s.rules.filter(r => r.trim()).length >= 2 ? true : 'List at least two',
                onNext(state) { state.rules = state.rules.map(r => r.trim()).filter(Boolean); },
            },
            {
                q: 'Break one.',
                render(state, body, ctx) {
                    body.append(h('<p class="sub">Tap a rule to crack it, then write the opposite.</p>'));
                    const list = h('<div class="tiles"></div>');
                    const crack = '<svg class="crack" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 22 L14 17 L22 27 L36 13 L47 25 L58 11 L70 23 L82 15 L92 24 L100 19"/></svg>';
                    function paint(repaired) {
                        list.innerHTML = state.rules.map((r, i) => {
                            const broken = state.broken == i;
                            return `<div><button type="button" class="rule-tile${broken ? ' broken' : ''}${repaired == i ? ' repaired' : ''}" data-tile="${i}" aria-pressed="${broken}">
                                <span class="rule-text">${esc(r)}</span>${broken ? crack : ''}</button>
                                ${broken ? `<div class="opposite"><label class="label" for="opp">The opposite</label><input type="text" id="opp" maxlength="100" autocomplete="off" value="${esc(state.opposites[i] || '')}"></div>` : ''}</div>`;
                        }).join('');
                        const opp = $('#opp', list);
                        if (opp) opp.addEventListener('input', () => { state.opposites[state.broken] = opp.value; ctx.save(); ctx.refresh(); });
                    }
                    list.addEventListener('click', e => {
                        const b = e.target.closest('[data-tile]');
                        if (!b) return;
                        const i = +b.dataset.tile;
                        if (i == state.broken) return;
                        // only one at a time: breaking this one repairs the last (its opposite is kept in case they come back)
                        const prev = state.broken;
                        state.broken = i;
                        ctx.save();
                        paint(prev);
                        ctx.refresh();
                        $('#opp', list).focus();
                    });
                    paint();
                    body.append(list);
                },
                ok: s => s.broken < 0 ? 'Tap one rule' : (s.opposites[s.broken] || '').trim() ? true : 'Write the opposite',
            },
            {
                q: 'What in the world already behaves this way?',
                render(state, body, ctx) {
                    body.append(h(`<p class="quote"><span class="was">${esc(state.rules[state.broken])}</span>${esc(state.opposites[state.broken])}</p>`));
                    body.append(chipInput({
                        items: state.sources,
                        max: 12,
                        label: 'Add something that behaves this way',
                        placeholder: 'A thing, an animal, a machine…',
                        onChange() { ctx.save(); ctx.refresh(); },
                    }));
                    const verbs = hintVerbs();
                    const hint = h('<p class="sub" aria-live="polite"></p>');
                    const btn = h('<button type="button" class="btn small">Need a hint?</button>');
                    btn.addEventListener('click', () => {
                        hint.textContent = 'Think of things that ' + verbs[state.hint % verbs.length] + '.';
                        state.hint++;
                        btn.textContent = 'Another hint';
                        ctx.save();
                    });
                    body.append(btn, hint);
                },
                ok: s => s.sources.length >= 5 ? true : 'Add ' + (5 - s.sources.length) + ' more',
            },
            {
                q: 'Does it also do another part of the job?',
                render(state, body, ctx) {
                    body.append(h(`<p class="context">${esc(state.job)}</p>`));
                    body.append(h('<p class="sub">Answer for each one. Matches rise to the top. Then tap the one you’ll borrow from.</p>'));
                    const list = h('<div></div>');
                    function order() {
                        const rank = s => state.matches[s] === true ? 0 : state.matches[s] == null ? 1 : 2;
                        return state.sources.slice().sort((a, b) => rank(a) - rank(b));
                    }
                    function paint(moved) {
                        list.innerHTML = order().map(s => `<div class="match${moved == s ? ' fade-in' : ''}">
                            <button type="button" class="option" data-use="${esc(s)}" aria-pressed="${state.source == s}">${esc(s)}</button>
                            <div class="yn" role="group" aria-label="Does ${esc(s)} also do another part of the job?">
                                <button type="button" class="btn small" data-yes="${esc(s)}" aria-pressed="${state.matches[s] === true}">Yes</button>
                                <button type="button" class="btn small" data-no="${esc(s)}" aria-pressed="${state.matches[s] === false}">No</button></div></div>`).join('');
                    }
                    list.addEventListener('click', e => {
                        const b = e.target.closest('button');
                        if (!b) return;
                        if (b.dataset.use != null) state.source = b.dataset.use;
                        if (b.dataset.yes != null) state.matches[b.dataset.yes] = true;
                        if (b.dataset.no != null) state.matches[b.dataset.no] = false;
                        ctx.save();
                        paint(b.dataset.yes || b.dataset.no);
                        ctx.refresh();
                    });
                    paint();
                    body.append(list);
                },
                ok: s => s.source && s.sources.includes(s.source) ? true : 'Tap the one you’ll borrow from',
            },
            sketchStep('Sketch it.', {
                context: s => `${s.opposites[s.broken]} Borrowed from ${s.source}.`,
            }),
            saveStep(s => ({
                method: 'broken',
                source: s.source,
                job: s.job.trim(),
                category: s.product,
                brokenRule: { original: s.rules[s.broken], opposite: s.opposites[s.broken].trim() },
                sketch: s.sketch,
                note: (s.note || '').trim(),
            }), s => `${s.product} that borrows from ${s.source}`),
        ],
    };

    // ---------- 3. Verb Library ----------

    let pendingPhoto = null;

    const dayNumber = ts => { const d = new Date(ts); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); };

    function verbsPage(focusVerb, newId) {
        const entries = verbEntries();
        const today = dayNumber(Date.now());
        const first = entries.length ? Math.min(...entries.map(e => dayNumber(e.createdAt))) : today;
        const t = today - first, cycle = Math.floor(t / 30);
        const filled = new Set(entries.map(e => dayNumber(e.createdAt) - first));
        let squares = '';
        for (let i = cycle * 30; i < cycle * 30 + 30; i++) {
            squares += `<span class="day${filled.has(i) ? ' filled' : ''}${i == t ? ' today' : ''}"></span>`;
        }
        const days = filled.size;
        const groups = {};
        entries.forEach(e => { (groups[e.verb] = groups[e.verb] || []).push(e); });
        const verbs = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length || a.localeCompare(b));
        const shown = focusVerb && groups[focusVerb] ? [focusVerb] : verbs;

        const el = h(`<section>
            <div class="top"><a class="quit" href="#/" aria-label="All methods">←</a><span class="progress">Verb Library</span></div>
            <h1 class="q">Verb Library</h1>
            <p class="sub">One overlooked thing a day, filed by what it does.</p>
            <p>${entries.length ? `Day ${(t % 30) + 1} of 30 · ${days} ${days == 1 ? 'day' : 'days'} collected` : 'Your 30 days start with your first photo.'}</p>
            <div class="days" role="img" aria-label="${days} of 30 days collected">${squares}</div>
            <div class="row">
                <label class="btn primary big">Take a photo<input type="file" accept="image/*" capture="environment" hidden data-capture></label>
                <label class="btn">Upload one<input type="file" accept="image/*" hidden data-capture></label>
            </div>
            ${verbs.length ? `<nav class="verb-tabs" aria-label="Filter by verb">
                <a class="chip" href="#/verbs" aria-current="${!focusVerb}">All</a>
                ${verbs.map(v => `<a class="chip" href="#/verbs?v=${encodeURIComponent(v)}" aria-current="${focusVerb == v}">${esc(v)} (${groups[v].length})</a>`).join('')}</nav>` : ''}
            <div class="verb-groups">${shown.map(v => `<div class="verb-group"><h2>${esc(v)} <span>${groups[v].length}</span></h2>
                <div class="photos">${groups[v].map(e => `<figure class="photo${e.id == newId ? ' new' : ''}"><img data-blob="${esc(e.photo)}" alt="Something that ${esc(v)}${e.place ? ', seen at ' + esc(e.place) : ''}">
                    ${e.place ? `<figcaption>${esc(e.place)}</figcaption>` : ''}</figure>`).join('')}</div></div>`).join('')}</div>
            ${!verbs.length ? '<p class="empty">Nothing filed yet. Look down on your next walk.</p>' : ''}
        </section>`);
        $$('[data-capture]', el).forEach(input => input.addEventListener('change', () => {
            const file = input.files[0];
            if (!file) return;
            readImage(file).then(src => {
                pendingPhoto = src;
                location.hash = '#/verbs/new';
            }).catch(() => toast('That file isn’t a photo.'));
        }));
        $('#app').replaceChildren(el);
        hydrate(el);
        if (newId) { const n = $('.photo.new', el); if (n) n.scrollIntoView({ block: 'center' }); }
    }

    const CAPTURE = {
        key: 'verb',
        name: 'Verb Library',
        home: '#/verbs',
        init: () => ({ step: 0, photo: null, verb: '', place: '' }),
        steps: [
            {
                q: 'Capture something overlooked.',
                render(state, body, ctx) {
                    if (state.photo) body.append(h(`<img class="preview-photo" data-blob="${esc(state.photo)}" alt="Your photo">`));
                    const row = h(`<div class="row"><label class="btn primary big">${state.photo ? 'Retake' : 'Take a photo'}<input type="file" accept="image/*" capture="environment" hidden></label>
                        <label class="btn">Upload one<input type="file" accept="image/*" hidden></label></div>`);
                    $$('input', row).forEach(input => input.addEventListener('change', () => {
                        const file = input.files[0];
                        if (!file) return;
                        readImage(file).then(src => {
                            state.photo = 'vb-' + uid();
                            blobs.put(state.photo, src);
                            state.step = 1;
                            ctx.save();
                            ctx.render();
                        }).catch(() => toast('That file isn’t a photo.'));
                    }));
                    body.append(row);
                },
                ok: s => s.photo ? true : 'Take or upload a photo',
            },
            {
                q: 'What does it do? One verb.',
                render(state, body, ctx) {
                    body.append(h(`<img class="preview-photo" data-blob="${esc(state.photo)}" alt="Your photo">`));
                    const input = h('<input type="text" id="verb" maxlength="24" autocomplete="off" autocapitalize="off" enterkeyhint="next" aria-label="One verb" placeholder="grips, stacks, sags…">');
                    input.value = state.verb;
                    const msg = h('<p class="msg" aria-live="polite"></p>');
                    input.addEventListener('input', () => { state.verb = input.value; msg.textContent = ''; ctx.save(); ctx.refresh(); });
                    input.addEventListener('keydown', e => { if (e.key == 'Enter') ctx.next(); });
                    const mine = [...new Set(verbEntries().map(e => e.verb))];
                    const quick = h(`<div class="chip-row" style="margin-top:12px">${mine.concat(VERBS.filter(v => !mine.includes(v))).slice(0, 16)
                        .map(v => `<button type="button" class="chip" data-verb="${esc(v)}">${esc(v)}</button>`).join('')}</div>`);
                    quick.addEventListener('click', e => {
                        const b = e.target.closest('[data-verb]');
                        if (!b) return;
                        state.verb = input.value = b.dataset.verb;
                        ctx.save();
                        ctx.next();
                    });
                    body.append(input, msg, quick);
                },
                ok: s => /^[a-z][a-z'-]*$/.test(s.verb.trim().toLowerCase()) ? true : s.verb.trim() ? 'One word, like “grips”' : 'Type a verb or tap one',
                onNext(state) { state.verb = state.verb.trim().toLowerCase(); },
            },
            {
                q: 'Where did you see it?',
                next: 'File it',
                render(state, body, ctx) {
                    body.append(h('<p class="sub">Optional.</p>'));
                    const input = h('<input type="text" id="place" maxlength="60" autocomplete="off" enterkeyhint="done" aria-label="Where you saw it" placeholder="Hardware store, subway, my kitchen…">');
                    input.value = state.place;
                    input.addEventListener('input', () => { state.place = input.value; ctx.save(); });
                    input.addEventListener('keydown', e => { if (e.key == 'Enter') ctx.next(); });
                    body.append(input);
                },
                onNext(state, ctx) {
                    const entry = { id: uid(), photo: state.photo, verb: state.verb, place: state.place.trim(), createdAt: Date.now() };
                    store.set('verbs', [entry].concat(verbEntries()));
                    ctx.done();
                    location.hash = '#/verbs?v=' + encodeURIComponent(entry.verb) + '&new=' + entry.id;
                    return false;
                },
            },
        ],
    };

    // ---------- 4. Collision ----------

    // the person's own verbs once the library holds 10 entries
    function collisionVerbs() {
        const entries = verbEntries();
        if (entries.length >= 10) return { list: [...new Set(entries.map(e => e.verb))], mine: true };
        return { list: VERBS, mine: false };
    }
    const sessionPairs = () => { try { return JSON.parse(sessionStorage.getItem('invent.pairs') || '[]'); } catch (e) { return []; } };
    function usePair(pair) {
        const used = sessionPairs();
        used.push(pair);
        try { sessionStorage.setItem('invent.pairs', JSON.stringify(used)); } catch (e) {}
    }
    const locks = () => store.get('collision.locks', { verb: false, category: false });

    // next unused pairing, holding any locked reel still; null when the locked reel has run out
    function nextPair(current) {
        const l = locks(), used = new Set(sessionPairs());
        const verbs = l.verb && current ? [current.verb] : collisionVerbs().list;
        const cats = l.category && current ? [current.category] : CATEGORIES;
        const options = [];
        verbs.forEach(v => cats.forEach(c => { if (!used.has(v + '|' + c)) options.push({ verb: v, category: c }); }));
        return options.length ? pick(options) : null;
    }

    function collisionHistory() { return store.get('collision.history', []); }
    function saveHistory(state) {
        if (!state.ideas.some(t => t.trim())) return;
        const list = collisionHistory().filter(x => x.id != state.histId);
        state.histId = state.histId || uid();
        list.unshift({ id: state.histId, verb: state.verb, category: state.category, ideas: state.ideas.slice(), star: state.star, createdAt: Date.now() });
        store.set('collision.history', list.slice(0, 200));
    }

    const COLLISION = {
        key: 'collision',
        name: 'Collision',
        init() {
            const p = nextPair(null) || { verb: pick(VERBS), category: pick(CATEGORIES) };
            usePair(p.verb + '|' + p.category);
            return { step: 0, verb: p.verb, category: p.category, ideas: ['', '', ''], timers: {}, star: -1, histId: null, title: null };
        },
        steps: [
            {
                q: 'Spin.',
                next: 'Write ideas',
                render(state, body, ctx) {
                    const source = collisionVerbs();
                    const reel = (k, label) => `<div class="reel-wrap"><div class="reel-label">${label}</div>
                        <div class="reel" data-reel="${k}" aria-live="polite"><div class="reel-strip"><div class="reel-item">${esc(state[k])}</div></div></div>
                        <button type="button" class="btn small" data-lock="${k}" aria-pressed="${!!locks()[k]}">${locks()[k] ? 'Locked' : 'Lock'}</button></div>`;
                    const el = h(`<div><div class="reels">${reel('verb', source.mine ? 'Your verbs' : 'Verb')}<span class="plus" aria-hidden="true">+</span>${reel('category', 'Category')}</div>
                        <button type="button" class="btn big" data-spin>Spin again</button><p class="msg" aria-live="polite"></p></div>`);
                    const msg = $('.msg', el);
                    $$('[data-lock]', el).forEach(b => b.addEventListener('click', () => {
                        const l = locks();
                        l[b.dataset.lock] = !l[b.dataset.lock];
                        store.set('collision.locks', l);
                        b.setAttribute('aria-pressed', l[b.dataset.lock]);
                        b.textContent = l[b.dataset.lock] ? 'Locked' : 'Lock';
                        msg.textContent = '';
                    }));
                    $('[data-spin]', el).addEventListener('click', () => {
                        const l = locks();
                        if (l.verb && l.category) { msg.textContent = 'Both reels are locked. Unlock one to spin.'; return; }
                        const p = nextPair(state);
                        if (!p) {
                            msg.textContent = 'Every pairing with “' + (l.verb ? state.verb : state.category) + '” has come up this session. Unlock it to keep going.';
                            return;
                        }
                        msg.textContent = '';
                        saveHistory(state);  // a new spin never throws away ideas from the last one
                        usePair(p.verb + '|' + p.category);
                        ['verb', 'category'].forEach(k => { if (p[k] != state[k]) spinReel($(`[data-reel="${k}"]`, el), k == 'verb' ? source.list : CATEGORIES, p[k]); });
                        Object.assign(state, { verb: p.verb, category: p.category, ideas: ['', '', ''], timers: {}, star: -1, histId: null, title: null });
                        ctx.save();
                    });
                    body.append(el);
                    const past = collisionHistory();
                    if (past.length) {
                        body.append(h(`<details class="history"><summary>History (${past.length})</summary><ul>${past.slice(0, 30).map(x =>
                            `<li><strong>${esc(x.verb)} + ${esc(x.category)}</strong><br>${x.ideas.filter(t => t.trim()).map((t, i) => esc(t) + (x.star == i ? ' ★' : '')).join('<br>')}</li>`).join('')}</ul></details>`));
                    }
                },
            },
            {
                q: 'Write three ideas.',
                render(state, body, ctx) {
                    ctx.top.append(timer(ctx, state.timers, 'write', 180));
                    body.append(h(`<p class="pairing">“${esc(state.verb)}” + ${esc(state.category)}</p>`));
                    state.ideas.forEach((text, i) => {
                        const area = h(`<textarea maxlength="200" aria-label="Idea ${i + 1}" placeholder="${esc('A ' + state.category + ' that ' + state.verb + '…')}" style="margin-bottom:10px;min-height:72px"></textarea>`);
                        area.value = text;
                        area.addEventListener('input', () => { state.ideas[i] = area.value; ctx.save(); ctx.refresh(); });
                        body.append(area);
                    });
                },
                ok: s => s.ideas.some(t => t.trim()) ? true : 'Write at least one',
            },
            {
                q: 'Star one.',
                render(state, body, ctx) {
                    body.append(h('<p class="sub">It becomes a card. The others stay in history.</p>'));
                    const list = h(`<div class="options star-list">${state.ideas.map((t, i) => t.trim() ? `<button type="button" class="option" data-star="${i}" aria-pressed="${state.star == i}">
                        <span class="star" aria-hidden="true">${state.star == i ? '★' : '☆'}</span><span>${esc(t)}</span></button>` : '').join('')}</div>`);
                    list.addEventListener('click', e => {
                        const b = e.target.closest('[data-star]');
                        if (!b) return;
                        state.star = +b.dataset.star;
                        $$('[data-star]', list).forEach(x => {
                            const on = x == b;
                            x.setAttribute('aria-pressed', on);
                            $('.star', x).textContent = on ? '★' : '☆';
                        });
                        ctx.save();
                        ctx.refresh();
                    });
                    body.append(list);
                },
                ok: s => s.star > -1 && (s.ideas[s.star] || '').trim() ? true : 'Tap one to star it',
                onNext(state) { saveHistory(state); },
            },
            saveStep(s => ({
                method: 'collision',
                source: s.verb,
                category: s.category,
                job: s.ideas[s.star].trim(),
                note: s.ideas.filter((t, i) => i != s.star && t.trim()).map(t => 'Also: ' + t.trim()).join('\n'),
            }), s => s.ideas[s.star].trim()),
        ],
    };

    function spinReel(reel, list, final) {
        const strip = $('.reel-strip', reel);
        if (reducedMotion()) {
            strip.classList.add('fade');
            strip.style.opacity = 0;
            setTimeout(() => { strip.innerHTML = `<div class="reel-item">${esc(final)}</div>`; strip.style.opacity = 1; }, 200);
            return;
        }
        const items = [strip.textContent.trim()];
        for (let i = 0; i < 10; i++) items.push(pick(list));
        items.push(final);
        strip.innerHTML = items.map(t => `<div class="reel-item">${esc(t)}</div>`).join('');
        strip.style.transition = 'none';
        strip.style.transform = 'translateY(0)';
        void strip.offsetHeight;
        strip.style.transition = 'transform 0.8s cubic-bezier(.15,.8,.25,1)';
        strip.style.transform = `translateY(-${(items.length - 1) * reel.clientHeight}px)`;
        strip.addEventListener('transitionend', () => {
            strip.style.transition = 'none';
            strip.style.transform = '';
            strip.innerHTML = `<div class="reel-item">${esc(final)}</div>`;
        }, { once: true });
    }

    // ---------- 5. One Change ----------

    function baseInfo(base) {
        if (!base) return null;
        if (base.type == 'idea') {
            const i = getIdea(base.id);
            return i && { title: i.title, source: i.source, job: i.job, sketch: i.sketch, traits: i.traits || [], category: i.category };
        }
        const o = OBJECTS.find(x => x.id == base.id);
        return o && { title: o.name, source: o.name, job: '', object: o, traits: [] };
    }

    function baseSummary(info) {
        const img = info.sketch ? `<img data-blob="${esc(info.sketch)}" alt="">` : info.object ? art(info.object.id) : '';
        return h(`<figure class="obj-card compact">${img ? `<div class="obj-img">${img}</div>` : ''}
            <figcaption><div class="obj-name">${esc(info.title)}</div>${info.job && info.job != info.title ? `<div class="obj-sub">${esc(info.job)}</div>` : ''}</figcaption></figure>`);
    }

    const written = s => DIALS.filter(d => s.versions[d.name] && s.versions[d.name].line.trim());

    const CHANGE = {
        key: 'change',
        name: 'One Change',
        init: opts => ({ step: opts.id ? 1 : 0, base: opts.id ? { type: 'idea', id: opts.id } : null, loaded: !!opts.id, dial: null, versions: {}, pick: null, title: null }),
        firstStep: s => s.loaded ? 1 : 0,
        steps: [
            Object.assign(pickIdeaStep('What are you changing?', 'base'), {
                onNext(state) {
                    // a different starting point starts the versions over
                    const key = state.base.type + ':' + state.base.id;
                    if (state.baseKey && state.baseKey != key) Object.assign(state, { dial: null, versions: {}, pick: null, title: null });
                    state.baseKey = key;
                },
            }),
            {
                q: 'Turn one dial. What happens?',
                render(state, body, ctx) {
                    const info = baseInfo(state.base);
                    if (!info) { body.append(h('<p class="empty">That idea is gone. Go back and pick another.</p>')); return; }
                    body.append(baseSummary(info));
                    const dials = h('<div class="dials"></div>'), lineBox = h('<div class="line-box" aria-live="polite"></div>'), tray = h('<ol class="versions"></ol>');
                    body.append(dials, lineBox, h('<h2 class="h2">Your four versions</h2>'), tray);
                    const setting = d => state.dial == d.name ? state.versions[d.name].setting : 'same';
                    function paintDials(snapped) {
                        dials.innerHTML = DIALS.map(d => `<div class="dial${state.dial == d.name ? ' active' : ''}${snapped == d.name ? ' snap' : ''}" data-dial="${d.name}">
                            <div class="dial-name"><span>${d.name}</span><span class="dial-val">${esc(setting(d))}</span></div>
                            <div class="stops" role="group" aria-label="${d.name}">${d.stops.map(s => `<button type="button" class="stop" data-stop="${esc(s)}" aria-pressed="${setting(d) == s}">${esc(s)}</button>`).join('')}</div></div>`).join('');
                    }
                    function paintLine(snapped) {
                        const note = snapped ? `<p class="sub">${esc(snapped)} snapped back to same. Its version is kept below.</p>` : '';
                        if (!state.dial) { lineBox.innerHTML = note + '<p class="sub">Turn one dial off “same”. The rest stay put.</p>'; return; }
                        const v = state.versions[state.dial];
                        lineBox.innerHTML = note + `<label class="label" for="line">${esc(state.dial)}: ${esc(v.setting)}. What happens?</label>
                            <input type="text" id="line" maxlength="140" autocomplete="off" placeholder="One line">`;
                        const input = $('#line', lineBox);
                        input.value = v.line;
                        input.addEventListener('input', () => { v.line = input.value; ctx.save(); paintTray(); ctx.refresh(); });
                    }
                    function paintTray() {
                        tray.innerHTML = DIALS.map(d => {
                            const v = state.versions[d.name];
                            const text = v ? esc(v.setting) + ': ' + (v.line.trim() ? esc(v.line) : '<span class="muted">write what happens</span>') : '<span class="muted">not turned yet</span>';
                            return `<li><button type="button" class="version${v && v.line.trim() ? ' done' : ''}" data-open="${d.name}"><strong>${d.name}</strong> · ${text}</button></li>`;
                        }).join('');
                    }
                    // turning a second dial snaps the first back to its original setting
                    function turn(name, stop) {
                        const prev = state.dial;
                        if (stop == 'same') { if (prev == name) state.dial = null; }
                        else {
                            const v = state.versions[name];
                            state.versions[name] = { setting: stop, line: v ? v.line : '' };
                            state.dial = name;
                        }
                        const snapped = prev && prev != state.dial && state.dial ? prev : null;
                        ctx.save();
                        paintDials(snapped);
                        paintLine(snapped);
                        paintTray();
                        ctx.refresh();
                        const input = $('#line', lineBox);
                        if (input && !input.value) input.focus({ preventScroll: true });
                    }
                    dials.addEventListener('click', e => {
                        const b = e.target.closest('.stop');
                        if (b) turn(b.closest('.dial').dataset.dial, b.dataset.stop);
                    });
                    tray.addEventListener('click', e => {
                        const b = e.target.closest('[data-open]');
                        if (!b) return;
                        const v = state.versions[b.dataset.open];
                        if (v) turn(b.dataset.open, v.setting);
                        else $(`[data-dial="${b.dataset.open}"] .stop`, dials).focus();
                    });
                    paintDials();
                    paintLine();
                    paintTray();
                },
                ok: s => !baseInfo(s.base) ? 'Go back and pick one' : written(s).length == 4 ? true : written(s).length + ' of 4 versions written',
            },
            {
                q: 'Which version wins?',
                render(state, body, ctx) {
                    const info = baseInfo(state.base);
                    body.append(h(`<p class="sub">The original, ${esc(info.title)}, stays as it is.</p>`));
                    const grid = h(`<div class="compare">${DIALS.map(d => {
                        const v = state.versions[d.name];
                        return `<button type="button" class="option" data-pick="${d.name}" aria-pressed="${state.pick == d.name}"><strong>${d.name} · ${esc(v.setting)}</strong><span>${esc(v.line)}</span></button>`;
                    }).join('')}</div>`);
                    grid.addEventListener('click', e => {
                        const b = e.target.closest('[data-pick]');
                        if (!b) return;
                        state.pick = b.dataset.pick;
                        $$('[data-pick]', grid).forEach(x => x.setAttribute('aria-pressed', x == b));
                        ctx.save();
                        ctx.refresh();
                    });
                    body.append(grid);
                },
                ok: s => s.pick ? true : 'Pick one',
            },
            saveStep(s => {
                const info = baseInfo(s.base) || {}, v = s.versions[s.pick];
                return {
                    method: 'change',
                    parentId: s.base.type == 'idea' ? s.base.id : null,
                    source: info.source,
                    category: info.category,
                    job: v.line.trim(),
                    traits: (info.traits || []).slice(),
                    change: { dial: s.pick, setting: v.setting },
                    note: DIALS.filter(d => d.name != s.pick).map(d => `${d.name} · ${s.versions[d.name].setting}: ${s.versions[d.name].line.trim()}`).join('\n'),
                };
            }, s => ((baseInfo(s.base) || {}).title || 'Idea') + ', ' + s.versions[s.pick].setting),
        ],
    };

    // ---------- 6. Gut Check ----------

    function gutResult(s) {
        const passes = [s.rec.got === true, s.fit === true, s.honesty === true, !s.noBuyer && !vagueBuyer(s.buyer)];
        const fails = passes.filter(p => !p).length;
        return { passes, fails, result: fails == 0 ? 'keep' : fails <= 2 ? 'rework' : 'dropped' };
    }

    async function shareSketch(idea) {
        const text = 'Quick test: look at this for two seconds, then tell me what it was made from.';
        const src = await blobs.get(idea.sketch);
        if (!src) return;
        try {
            const blob = await (await fetch(src)).blob();
            const file = new File([blob], 'sketch.png', { type: blob.type });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], text });
                return;
            }
        } catch (e) {
            if (e.name == 'AbortError') return;
        }
        const a = document.createElement('a');
        a.href = src;
        a.download = 'sketch.png';
        a.click();
        try { await navigator.clipboard.writeText(text); toast('Sketch downloaded. The question is copied: send both.'); }
        catch (e) { toast('Sketch downloaded. Send it and ask what it was made from.'); }
    }

    const yesNo = (value, attr) => `<div class="yesno"><button type="button" class="btn" data-${attr}="yes" aria-pressed="${value === true}">Yes</button>
        <button type="button" class="btn" data-${attr}="no" aria-pressed="${value === false}">No</button></div>`;

    function bindYesNo(body, attr, set) {
        body.addEventListener('click', e => {
            const b = e.target.closest(`[data-${attr}]`);
            if (!b) return;
            $$(`[data-${attr}]`, body).forEach(x => x.setAttribute('aria-pressed', x == b));
            set(b.dataset[attr] == 'yes');
        });
    }

    const CHECK = {
        key: 'check',
        name: 'Gut Check',
        init: opts => ({ step: opts.id ? 1 : 0, ideaId: opts.id || null, loaded: !!opts.id, rec: { phase: 'ready', answer: '', got: null }, fit: null, why: '', honesty: null, buyer: '', noBuyer: false }),
        firstStep: s => s.loaded ? 1 : 0,
        steps: [
            Object.assign(pickIdeaStep('Which idea are you testing?', 'ideaId'), {
                onNext(state) {
                    if (state.checkedId != state.ideaId) Object.assign(state, { rec: { phase: 'ready', answer: '', got: null }, fit: null, why: '', honesty: null, buyer: '', noBuyer: false });
                    state.checkedId = state.ideaId;
                },
            }),
            {
                q: 'What was it made from?',
                render(state, body, ctx) {
                    const idea = getIdea(state.ideaId);
                    if (!idea) { body.append(h('<p class="empty">That idea is gone. Go back and pick another.</p>')); return; }
                    const rec = state.rec;
                    if (rec.phase == 'shown') rec.phase = 'answer';  // reloaded mid-flash: the two seconds are over
                    if (rec.phase == 'ready') {
                        if (!idea.sketch) {
                            body.append(h('<p class="sub">This one has no sketch yet. Draw it fast, then someone can test it.</p>'));
                            const holder = { sketch: null };
                            body.append(sketchPad(holder, 'sketch', () => {
                                const fresh = getIdea(state.ideaId);
                                fresh.sketch = holder.sketch;
                                putIdea(fresh);
                            }));
                            const ready = h('<button type="button" class="btn big">Sketch done</button>');
                            ready.addEventListener('click', () => { if (getIdea(state.ideaId).sketch) ctx.render(); else toast('Draw something first.'); });
                            body.append(ready);
                            return;
                        }
                        body.append(h('<p class="sub">You’ll see the sketch for two seconds. This works best when someone else looks and answers.</p>'));
                        const row = h('<div class="row"><button type="button" class="btn primary big" data-show>Show it for 2 seconds</button><button type="button" class="btn" data-share>Send it to someone</button></div>');
                        $('[data-share]', row).addEventListener('click', () => shareSketch(idea));
                        $('[data-show]', row).addEventListener('click', () => {
                            rec.phase = 'shown';
                            ctx.save();
                            const flash = h(`<div class="flash"><img class="sketch-img" data-blob="${esc(idea.sketch)}" alt="The sketch"><div class="flash-bar"></div></div>`);
                            body.replaceChildren(flash);
                            hydrate(flash);
                            const t = setTimeout(() => { rec.phase = 'answer'; ctx.save(); ctx.render(); }, 2000);
                            ctx.onLeave(() => clearTimeout(t));
                        });
                        body.append(row);
                    } else if (rec.phase == 'answer') {
                        const form = h(`<form><label class="label" for="guess">What was it made from?</label><input type="text" id="guess" maxlength="80" autocomplete="off" enterkeyhint="done">
                            <div class="row"><button class="btn primary big" type="submit">Reveal</button></div></form>`);
                        $('input', form).value = rec.answer;
                        $('input', form).addEventListener('input', e => { rec.answer = e.target.value; ctx.save(); });
                        form.addEventListener('submit', e => { e.preventDefault(); rec.phase = 'reveal'; ctx.save(); ctx.render(); });
                        body.append(form);
                        setTimeout(() => $('input', form).focus());
                    } else {
                        body.append(h(`<p class="quote"><span class="was">They said: ${esc(rec.answer || 'nothing')}</span>It was made from ${esc(idea.source || 'an unnamed source')}.</p>`));
                        body.append(h('<p class="label">Did they get it?</p>'));
                        body.append(h(yesNo(rec.got, 'got')));
                        bindYesNo(body, 'got', v => { rec.got = v; ctx.save(); ctx.refresh(); });
                        const again = h('<button type="button" class="btn small ghost">Try with someone else</button>');
                        again.addEventListener('click', () => { Object.assign(rec, { phase: 'ready', answer: '', got: null }); ctx.save(); ctx.render(); });
                        body.append(again);
                    }
                },
                ok: s => s.rec.got == null ? 'Finish the two-second test' : true,
            },
            {
                q: 'Does the source’s natural behavior make the new job better?',
                render(state, body, ctx) {
                    const idea = getIdea(state.ideaId);
                    body.append(h(`<p class="context">${esc(idea.source)} → ${esc(idea.job || idea.title)}</p>`));
                    body.append(h(yesNo(state.fit, 'fit')));
                    bindYesNo(body, 'fit', v => { state.fit = v; ctx.save(); ctx.refresh(); });
                    body.append(h('<label class="label" for="why">Why? One sentence.</label>'));
                    const why = h('<textarea id="why" maxlength="200"></textarea>');
                    why.value = state.why;
                    why.addEventListener('input', () => { state.why = why.value; ctx.save(); ctx.refresh(); });
                    body.append(why);
                },
                ok: s => s.fit == null ? 'Yes or no' : !s.why.trim() ? 'Say why in one sentence' : true,
            },
            {
                q: 'Can you still see what it came from?',
                render(state, body, ctx) {
                    const idea = getIdea(state.ideaId);
                    if (idea.sketch) body.append(h(`<img class="sketch-img" data-blob="${esc(idea.sketch)}" alt="The sketch">`));
                    body.append(h(`<p class="sub">It came from ${esc(idea.source)}.</p>`));
                    body.append(h(yesNo(state.honesty, 'honest')));
                    bindYesNo(body, 'honest', v => { state.honesty = v; ctx.save(); ctx.refresh(); });
                },
                ok: s => s.honesty == null ? 'Yes or no' : true,
            },
            {
                q: 'Who would pay for this?',
                next: 'See the result',
                render(state, body, ctx) {
                    body.append(h('<p class="sub">Name a specific buyer: a kind of person, a shop, a business.</p>'));
                    const input = h('<input type="text" id="buyer" maxlength="100" autocomplete="off" aria-label="Who would pay for this">');
                    input.value = state.buyer;
                    const msg = h('<p class="msg" aria-live="polite"></p>');
                    const none = h(`<button type="button" class="btn small ghost" aria-pressed="${state.noBuyer}">I can’t name one</button>`);
                    const check = () => {
                        const vague = state.buyer.trim() && vagueBuyer(state.buyer);
                        msg.textContent = vague ? '“' + state.buyer.trim() + '” isn’t a buyer. Who, exactly?' : '';
                        return vague;
                    };
                    input.addEventListener('input', () => { state.buyer = input.value; state.noBuyer = false; none.setAttribute('aria-pressed', 'false'); msg.textContent = ''; ctx.save(); ctx.refresh(); });
                    input.addEventListener('change', () => { if (check()) replay(input, 'shake'); });
                    none.addEventListener('click', () => {
                        state.noBuyer = !state.noBuyer;
                        none.setAttribute('aria-pressed', state.noBuyer);
                        if (state.noBuyer) { state.buyer = ''; input.value = ''; msg.textContent = ''; }
                        ctx.save();
                        ctx.refresh();
                    });
                    body.append(input, msg, none);
                },
                ok: s => s.noBuyer ? true : !s.buyer.trim() ? 'Name a buyer' : vagueBuyer(s.buyer) ? '“' + s.buyer.trim() + '” isn’t a buyer. Who, exactly?' : true,
                onNext(state) {
                    const idea = getIdea(state.ideaId);
                    const r = gutResult(state);
                    idea.check = {
                        recognition: { answer: state.rec.answer.trim(), got: state.rec.got },
                        fit: { pass: state.fit, why: state.why.trim() },
                        honesty: state.honesty,
                        buyer: state.noBuyer ? null : state.buyer.trim(),
                        fails: r.fails,
                        result: r.result,
                        at: Date.now(),
                    };
                    idea.status = r.result;
                    putIdea(idea);
                },
            },
            {
                q: s => ({ keep: 'Keep it.', rework: 'Rework it.', dropped: 'Drop it.' })[gutResult(s).result],
                next: 'Next',
                render(state, body, ctx) {
                    const idea = getIdea(state.ideaId), r = gutResult(state);
                    const rule = { keep: 'It passed all four.', rework: `It failed ${r.fails} of 4. One change might fix it.`, dropped: `It failed ${r.fails} of 4.` }[r.result];
                    body.append(h(`<div><p>${esc(idea.title)}</p><p class="sub">${rule}</p>${checkList(idea.check)}</div>`));
                    const label = { keep: 'Move to the prototype list', rework: 'Open One Change with this idea', dropped: 'Archive it' }[r.result];
                    ctx.body.closest('.screen').querySelector('[data-next]').textContent = label;
                    if (r.result == 'dropped') body.append(h('<p class="sub" style="margin-top:16px">Archived ideas are kept, never deleted. You can restore it any time.</p>'));
                },
                onNext(state, ctx) {
                    const r = gutResult(state).result;
                    ctx.done();
                    location.hash = r == 'keep' ? '#/ideas?f=keep' : r == 'rework' ? '#/change?id=' + state.ideaId : '#/ideas?f=dropped';
                    return false;
                },
            },
        ],
    };

    // ---------- pages ----------

    function page(html) {
        document.body.classList.remove('in-flow');
        const el = h(html);
        $('#app').replaceChildren(el);
        hydrate(el);
        window.scrollTo(0, 0);
        return el;
    }

    function themeLabel() {
        const t = store.get('theme', null);
        return t == 'dark' ? 'Dark' : t == 'light' ? 'Light' : 'Auto';
    }

    function home() {
        const list = ideas();
        const draft = key => {
            const d = store.get('draft.' + key, null);
            return d && d.step > 0 ? d : null;
        };
        const row = m => {
            const d = draft(m.key);
            return `<a class="method" href="#/${m.key}"><span class="m-n">${m.n}</span>
                <span class="m-body"><strong>${esc(m.name)}</strong><span>${esc(m.from)} → ${esc(m.to)}</span></span>
                <span class="m-side"><span class="m-time">${esc(m.time)}</span>${d ? `<span class="resume">Resume</span>` : ''}</span></a>
                ${d ? `<a class="restart" href="#/${m.key}?fresh=1">Start over</a>` : ''}`;
        };
        const keep = list.filter(i => i.status == 'keep').length;
        const el = page(`<section>
            <div class="home-head"><h1>Invent</h1><button type="button" class="btn small ghost" data-theme aria-label="Theme">${themeLabel()}</button></div>
            <p class="sub">Six short exercises for turning overlooked things into products. Each one ends with a saved idea.</p>
            <p class="section-label">Make ideas</p>
            ${METHODS.slice(0, 4).map(row).join('')}
            <p class="section-label">Sharpen</p>
            ${row(METHODS[4])}
            <p class="section-label">Test</p>
            ${row(METHODS[5])}
            <p class="section-label">Saved</p>
            <div class="row"><a class="btn" href="#/ideas">Your ideas (${list.filter(i => i.status != 'dropped').length})</a>
                <a class="btn" href="#/ideas?f=starred">★ Favs (${list.filter(i => i.starred && i.status != 'dropped').length})</a>
                <a class="btn" href="#/ideas?f=keep">Prototype list (${keep})</a></div>
        </section>`);
        $('[data-theme]', el).addEventListener('click', e => {
            const order = [null, 'dark', 'light'];
            const next = order[(order.indexOf(store.get('theme', null)) + 1) % 3];
            if (next) { store.set('theme', next); document.documentElement.dataset.theme = next; }
            else { store.del('theme'); delete document.documentElement.dataset.theme; }
            e.target.textContent = themeLabel();
        });
    }

    function ideasPage(filter) {
        const all = ideas();
        const tabs = [['all', 'All'], ['starred', '★ Favs'], ['new', 'New'], ['keep', 'Prototype list'], ['rework', 'Rework'], ['dropped', 'Archive']];
        const match = f => i => f == 'all' ? i.status != 'dropped' : f == 'starred' ? i.starred && i.status != 'dropped' : i.status == f;
        const list = all.filter(match(filter));
        page(`<section>
            <div class="top"><a class="quit" href="#/" aria-label="All methods">←</a><span class="progress">Ideas</span></div>
            <h1 class="q">${esc(filter == 'all' ? 'Your ideas' : (tabs.find(t => t[0] == filter) || tabs[0])[1])}</h1>
            <nav class="tabs" aria-label="Filter ideas">${tabs.map(t => `<a class="btn small" href="#/ideas${t[0] == 'all' ? '' : '?f=' + t[0]}" aria-current="${t[0] == filter}">${t[1]} (${all.filter(match(t[0])).length})</a>`).join('')}</nav>
            ${list.length ? `<div class="grid">${list.map(ideaTile).join('')}</div>` : `<p class="empty">${filter == 'all' ? 'Nothing yet. Pick a method and make one.' : 'Nothing here yet.'}</p>`}
            ${filter == 'dropped' && list.length ? '<p class="sub" style="margin-top:16px">Archived ideas are never deleted. Open one to restore it.</p>' : ''}
        </section>`);
    }

    function ideaActions(i) {
        return `<div class="row"><a class="btn primary" href="#/check?id=${esc(i.id)}">Gut Check it</a><a class="btn" href="#/change?id=${esc(i.id)}">One Change</a></div>`;
    }

    function labButton(i) {
        return i.lab
            ? `<p class="sub lab-sent">✓ In The Lab as “${esc(i.lab.name)}” · ${new Date(i.lab.at).toLocaleDateString()}</p>`
            : '<div class="row"><button type="button" class="btn" data-lab>Send to The Lab</button></div>';
    }

    const starButton = i => `<button type="button" class="btn star-btn" data-star aria-pressed="${!!i.starred}">${i.starred ? '★ Favorite' : '☆ + Favorite'}</button>`;

    function bindStar(el, i) {
        const b = $('[data-star]', el);
        b.addEventListener('click', () => {
            i.starred = !i.starred;
            putIdea(i);
            b.setAttribute('aria-pressed', i.starred);
            b.textContent = i.starred ? '★ Favorite' : '☆ + Favorite';
        });
    }

    function bindLab(el, i, rerender) {
        const b = $('[data-lab]', el);
        if (b) b.addEventListener('click', () => sendToLab(i, rerender));
    }

    function ideaPage(id) {
        const i = getIdea(id);
        if (!i) { page('<section><h1 class="q">Not found</h1><p><a class="btn" href="#/ideas">All ideas</a></p></section>'); return; }
        const el = page(`<section>
            <div class="top"><a class="quit" href="#/ideas" aria-label="All ideas">←</a><span class="progress">${esc(methodName(i.method))} · ${new Date(i.createdAt).toLocaleDateString()}</span></div>
            <h1 class="q">${esc(i.title)}</h1>
            <div class="title-row"><span class="status">${esc(STATUS[i.status])}</span>${starButton(i)}</div>
            ${ideaFacts(i)}
            ${ideaActions(i)}
            ${labButton(i)}
            <div class="row">${inspireButton()}<button type="button" class="btn ghost" data-archive>${i.status == 'dropped' ? 'Restore from archive' : 'Archive'}</button></div>
        </section>`);
        $('[data-inspire]', el).setAttribute('aria-pressed', !!i.spark);
        $('[data-inspire]', el).addEventListener('click', () => inspire({
            label: () => i.title,
            context: () => [i.job, labFields(i).description].filter(Boolean).join(' '),
            parentId: i.id,
            attached: () => i.spark || null,
            combine(spark) { i.spark = spark; putIdea(i); ideaPage(i.id); },
        }));
        bindLab(el, i, () => ideaPage(i.id));
        bindStar(el, i);
        $('[data-archive]', el).addEventListener('click', () => {
            i.status = i.status == 'dropped' ? (i.check && i.check.result != 'dropped' ? i.check.result : 'new') : 'dropped';
            putIdea(i);
            toast(i.status == 'dropped' ? 'Archived. It’s kept in the archive.' : 'Restored.');
            ideaPage(i.id);
        });
    }

    function savedPage(id) {
        const i = getIdea(id);
        if (!i) { location.hash = '#/ideas'; return; }
        const next = i.method == 'collision'
            ? `<div class="row"><a class="btn primary" href="#/collision?fresh=1">Spin again</a><a class="btn" href="#/change?id=${esc(i.id)}">Send to One Change</a></div>`
            : ideaActions(i);
        const el = page(`<section>
            <div class="top"><a class="quit" href="#/" aria-label="All methods">←</a><span class="progress">Saved</span></div>
            <h1 class="q">Saved: ${esc(i.title)}</h1>
            <div class="title-row">${starButton(i)}</div>
            ${ideaFacts(i)}
            ${next}
            ${labButton(i)}
            <p><a href="#/">Back to all six</a> · <a href="#/ideas">Your ideas</a></p>
            <h2 class="h2">How others did it</h2>
            <p class="sub">Each one keeps what the source does and still looks like where it came from.</p>
            <div class="examples">${EXAMPLES.map(x => `<div class="example"><strong>${esc(x.source)}</strong><span>${esc(x.does)}</span><span>→ ${esc(x.job)}</span></div>`).join('')}</div>
        </section>`);
        bindLab(el, i, () => savedPage(i.id));
        bindStar(el, i);
    }

    // ---------- router ----------

    function route() {
        leave();
        const raw = location.hash.replace(/^#\/?/, '');
        const [path, qs] = raw.split('?');
        const q = new URLSearchParams(qs || '');
        const [name, arg] = path.split('/');
        const fresh = q.get('fresh') == '1';
        const id = q.get('id');
        // drop one-shot params so a reload resumes instead of restarting
        if (fresh || id) history.replaceState(null, '', '#/' + path);
        const withIdea = (def, field) => {
            if (!id) return flow(def, { fresh });
            const d = store.get('draft.' + def.key, null);
            const same = d && (field == 'base' ? d.base && d.base.id == id : d.ideaId == id);
            flow(def, { fresh: !same, id });
        };
        switch (name) {
            case 'hidden': return flow(HIDDEN, { fresh });
            case 'broken': return flow(BROKEN, { fresh });
            case 'collision': return flow(COLLISION, { fresh });
            case 'verbs':
                if (arg == 'new') {
                    const photo = pendingPhoto;
                    pendingPhoto = null;
                    if (photo) {
                        const key = 'vb-' + uid();
                        blobs.put(key, photo);
                        store.set('draft.verb', { step: 1, photo: key, verb: '', place: '' });
                    }
                    return flow(CAPTURE, {});
                }
                return verbsPage(q.get('v'), q.get('new'));
            case 'change': return withIdea(CHANGE, 'base');
            case 'check': return withIdea(CHECK, 'ideaId');
            case 'ideas': return ideasPage(q.get('f') || 'all');
            case 'idea': return ideaPage(arg);
            case 'saved': return savedPage(arg);
            default: return home();
        }
    }

    window.addEventListener('hashchange', route);
    route();

    // inside The Lab's modal (?embed=1): Escape closes the modal unless a spark sheet is open
    if (document.documentElement.classList.contains('embed') && window.parent !== window) {
        document.addEventListener('keydown', e => {
            if (e.key == 'Escape' && !$('dialog[open]')) window.parent.postMessage('invent:close', location.origin);
        });
    }

    // exposed for testing in the console
    window.Invent = { store, blobs, ideas, addIdea, mentions, vagueBuyer, gutResult };
})();
