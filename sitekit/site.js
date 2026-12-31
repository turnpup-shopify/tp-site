// SiteKit: shared components + helpers for alexturney.com. No build step, no dependencies.
//
// Add to any page's <head>:
//   <link rel="stylesheet" href="/sitekit/site.css">
//   <script src="/sitekit/site.js" defer></script>
//
// Components (plain HTML tags):
//   <site-header></site-header>             brand + nav built from /sitekit/pages.json
//   <site-footer></site-footer>             year + the same nav
//   <edit-link href="…"></edit-link>        floating "Edit" pill (e.g. to the page's Google Sheet)
//   <page-list category="Work"></page-list> cards for pages in pages.json (category optional)
//   <sheet-list src="…/pub?output=csv" title="A" text="description" tag="classification"
//               sort="-total" limit="8"></sheet-list>   cards straight from a published sheet
//
// JS helpers (window.SiteKit):
//   SiteKit.sheet(url)    -> Promise of rows as objects keyed by header (blank header -> column letter),
//                            each with _row = its row number in the sheet and _cells = the raw,
//                            untrimmed cell values (for matching the sheet exactly). Real CSV parsing:
//                            commas, quotes and line breaks inside cells are fine.
//   SiteKit.parseCSV(txt) -> array of arrays
//   SiteKit.pages()       -> Promise of the pages.json entries
//   SiteKit.escape(str)   -> HTML-escaped string
//
// Opt out of analytics on a page with <script src="/sitekit/site.js" data-analytics="off" defer>.

(function () {
    var KIT = '/sitekit/';
    var GTM_ID = 'GTM-T4FHGCC';
    var script = document.currentScript;

    // ---------- helpers ----------

    function escape(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // RFC 4180 CSV: quoted cells may contain commas, doubled quotes and line breaks
    function parseCSV(text) {
        var rows = [], row = [], cell = '', inQuotes = false;
        for (var i = 0; i < text.length; i++) {
            var ch = text[i];
            if (inQuotes) {
                if (ch == '"' && text[i + 1] == '"') { cell += '"'; i++; }
                else if (ch == '"') { inQuotes = false; }
                else { cell += ch; }
            } else if (ch == '"') {
                inQuotes = true;
            } else if (ch == ',') {
                row.push(cell); cell = '';
            } else if (ch == '\n' || ch == '\r') {
                if (ch == '\r' && text[i + 1] == '\n') { i++; }
                row.push(cell); rows.push(row); row = []; cell = '';
            } else {
                cell += ch;
            }
        }
        if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
        return rows;
    }

    function columnLetter(i) {
        var s = '';
        for (i++; i > 0; i = Math.floor((i - 1) / 26)) { s = String.fromCharCode(65 + (i - 1) % 26) + s; }
        return s;
    }

    var sheetCache = {};
    function sheet(url) {
        if (!sheetCache[url]) {
            sheetCache[url] = fetch(url).then(function (r) {
                if (!r.ok) { throw new Error('Sheet ' + r.status); }
                return r.text();
            }).then(function (text) {
                var rows = parseCSV(text);
                var header = (rows.shift() || []).map(function (h, i) { return h.trim() || columnLetter(i); });
                return rows.map(function (cells, r) {
                    // every row also answers to its column letters (A, B, …); _cells keeps the untrimmed values
                    var obj = { _row: r + 2, _cells: cells };
                    header.forEach(function (h, i) {
                        var v = (cells[i] || '').trim();
                        obj[h] = v;
                        obj[columnLetter(i)] = v;
                    });
                    return obj;
                }).filter(function (obj) {
                    return header.some(function (h) { return obj[h] !== ''; });
                });
            });
        }
        return sheetCache[url];
    }

    var pagesPromise = null;
    function pages() {
        if (!pagesPromise) {
            pagesPromise = fetch(KIT + 'pages.json').then(function (r) { return r.json(); });
        }
        return pagesPromise;
    }

    function samePath(a, b) {
        var norm = function (p) { return p.replace(/index\.html$/, '').replace(/\/?$/, '/'); };
        return norm(a) == norm(b);
    }

    window.SiteKit = { sheet: sheet, parseCSV: parseCSV, pages: pages, escape: escape };

    // ---------- analytics (one place for every page) ----------

    if (!(script && script.dataset.analytics == 'off') && !window.google_tag_manager) {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
        var gtm = document.createElement('script');
        gtm.async = true;
        gtm.src = 'https://www.googletagmanager.com/gtm.js?id=' + GTM_ID;
        document.head.appendChild(gtm);
    }

    // ---------- components ----------

    function navLinks(list) {
        return list.filter(function (p) { return p.nav; }).map(function (p) {
            var current = samePath(location.pathname, p.path) ? ' aria-current="page"' : '';
            return '<a href="' + escape(p.path) + '"' + current + '>' + escape(p.title) + '</a>';
        }).join('');
    }

    customElements.define('site-header', class extends HTMLElement {
        connectedCallback() {
            this.innerHTML =
                '<header class="sk-header">' +
                    '<a class="sk-brand" href="/">Alex Turney</a>' +
                    '<button class="sk-menu" aria-expanded="false" aria-label="Menu">Menu</button>' +
                    '<nav class="sk-nav"></nav>' +
                '</header>';
            var nav = this.querySelector('.sk-nav');
            var button = this.querySelector('.sk-menu');
            button.addEventListener('click', function () {
                var open = button.getAttribute('aria-expanded') != 'true';
                button.setAttribute('aria-expanded', open);
                nav.classList.toggle('sk-open', open);
            });
            pages().then(function (list) { nav.innerHTML = navLinks(list); });
        }
    });

    customElements.define('site-footer', class extends HTMLElement {
        connectedCallback() {
            this.innerHTML =
                '<footer class="sk-footer">' +
                    '<span>&copy; ' + new Date().getFullYear() + ' Alex Turney</span>' +
                    '<nav class="sk-footer-nav"></nav>' +
                '</footer>';
            var nav = this.querySelector('.sk-footer-nav');
            pages().then(function (list) { nav.innerHTML = navLinks(list); });
        }
    });

    customElements.define('edit-link', class extends HTMLElement {
        connectedCallback() {
            this.innerHTML = '<a class="sk-edit" href="' + escape(this.getAttribute('href')) +
                '" target="_blank" rel="noopener">' + escape(this.getAttribute('label') || 'Edit') + '</a>';
        }
    });

    customElements.define('page-list', class extends HTMLElement {
        connectedCallback() {
            var el = this;
            var category = el.getAttribute('category');
            pages().then(function (list) {
                el.innerHTML = '<div class="sk-cards">' + list.filter(function (p) {
                    return (!category || p.category == category) && !samePath(location.pathname, p.path);
                }).map(function (p) {
                    return '<a class="sk-card" href="' + escape(p.path) + '">' +
                        (p.category ? '<span class="sk-tag">' + escape(p.category) + '</span>' : '') +
                        '<strong>' + escape(p.title) + '</strong>' +
                        (p.description ? '<span class="sk-card-text">' + escape(p.description) + '</span>' : '') +
                    '</a>';
                }).join('') + '</div>';
            });
        }
    });

    customElements.define('sheet-list', class extends HTMLElement {
        connectedCallback() {
            var el = this;
            var attr = function (name, fallback) { return el.getAttribute(name) || fallback; };
            var titleCol = attr('title', 'A'), textCol = attr('text', ''), tagCol = attr('tag', '');
            var sort = attr('sort', ''), limit = parseInt(attr('limit', '0'), 10);
            el.innerHTML = '<p class="sk-muted">Loading…</p>';
            sheet(attr('src', '')).then(function (rows) {
                if (sort) {
                    var desc = sort[0] == '-', col = sort.replace(/^-/, '');
                    rows = rows.slice().sort(function (a, b) {
                        var x = parseFloat(a[col]), y = parseFloat(b[col]);
                        var cmp = isNaN(x) || isNaN(y) ? String(a[col]).localeCompare(b[col]) : x - y;
                        return desc ? -cmp : cmp;
                    });
                }
                if (limit) { rows = rows.slice(0, limit); }
                el.innerHTML = '<div class="sk-cards">' + rows.map(function (row) {
                    return '<div class="sk-card">' +
                        (tagCol && row[tagCol] ? '<span class="sk-tag">' + escape(row[tagCol]) + '</span>' : '') +
                        '<strong>' + escape(row[titleCol]) + '</strong>' +
                        (textCol && row[textCol] ? '<span class="sk-card-text">' + escape(row[textCol]) + '</span>' : '') +
                    '</div>';
                }).join('') + '</div>';
            }).catch(function () {
                el.innerHTML = '<p class="sk-muted">Couldn’t load this sheet.</p>';
            });
        }
    });
})();
