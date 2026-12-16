#!/usr/bin/env node
// Builds every private case study into a password-locked page and publishes it.
//
//   node tools/case-studies.js            build all, then commit + push
//   node tools/case-studies.js --no-push  build all, don't touch git
//   node tools/case-studies.js --index    only rebuild the /case-studies/ index (no password)
//   node tools/case-studies.js --preview <page-name>   open a draft unencrypted, outside the repo (no password)
//
// Sources live OUTSIDE this public repo, one folder per case study:
//   ~/Documents/case-studies-private/<page-name>/index.md   (+ any images)
// Each becomes alexturney.com/case-studies/<page-name>.
//
// index.md can start with optional front matter:
//   ---
//   title: Headless Replatform
//   eyebrow: ILIA Beauty · 2024
//   summary: One or two sentences under the title.
//   ---
//
// The password is asked for once, used to encrypt every page, and never stored.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { execFileSync } = require('child_process');
const { marked } = require('./vendor/marked.umd.js');

const REPO = path.resolve(__dirname, '..');
const OUT_ROOT = path.join(REPO, 'case-studies');
const SRC_ROOT = path.resolve(process.env.CASE_STUDIES_DIR || path.join(os.homedir(), 'Documents', 'case-studies-private'));
const ITERATIONS = 600000; // PBKDF2-SHA256, slows down password guessing
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4' };
const PUSH = !process.argv.includes('--no-push');
const INDEX_ONLY = process.argv.includes('--index');
const PREVIEW = process.argv.includes('--preview') ? process.argv[process.argv.indexOf('--preview') + 1] : null;

function die(msg) { console.error('\n' + msg); process.exit(1); }

function askHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function parseFrontMatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  m[1].split(/\r?\n/).forEach(line => {
    const kv = line.match(/^(\w+)\s*:\s*(.*)$/);
    if (kv) meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, '');
  });
  return { meta, body: md.slice(m[0].length) };
}

function renderMarkdown(md, slug) {
  const { meta, body } = parseFrontMatter(md);
  let content = body;
  let title = meta.title;
  // no title in front matter: use the first "# Heading" and drop it from the body
  if (!title) {
    const h1 = content.match(/^#\s+(.+)$/m);
    if (h1) { title = h1[1].trim(); content = content.replace(h1[0], ''); }
  }
  title = title || slug.replace(/-/g, ' ');
  const header =
    (meta.eyebrow ? `<p class="eyebrow">${escapeHtml(meta.eyebrow)}</p>\n  ` : '') +
    `<h1 class="title">${escapeHtml(title)}</h1>` +
    (meta.summary ? `\n  <p class="lede">${escapeHtml(meta.summary)}</p>` : '');
  const template = fs.readFileSync(path.join(__dirname, 'case-study-page.html'), 'utf8');
  const html = template
    .split('{{TITLE}}').join(escapeHtml(title))
    .replace('{{HEADER}}', () => header)
    .replace('{{CONTENT}}', () => styleTables(marked.parse(content)));
  return { title, html };
}

// one-row tables become stat tiles; every table scrolls sideways on small screens
function styleTables(html) {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (m, inner) => {
    const rows = (inner.match(/<tbody>([\s\S]*?)<\/tbody>/) || [, ''])[1].match(/<tr>/g) || [];
    return `<div class="table-wrap"><table${rows.length === 1 ? ' class="stats"' : ''}>${inner}</table></div>`;
  });
}

// swap relative image paths for data URIs so images are locked inside the page too
function inlineAssets(html, dir, warn) {
  const embed = (ref) => {
    if (/^(https?:|data:|\/\/|#|mailto:)/.test(ref)) return null;
    const file = path.resolve(dir, decodeURI(ref.split(/[?#]/)[0]));
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) return null;
    if (!fs.existsSync(file)) { warn(`missing image: ${ref}`); return null; }
    const buf = fs.readFileSync(file);
    if (buf.length > 2 * 1024 * 1024) warn(`${ref} is ${(buf.length / 1048576).toFixed(1)} MB; resize to ~1600px wide to keep the page fast`);
    return `data:${type};base64,${buf.toString('base64')}`;
  };
  html = html.replace(/(<(?:img|source|video)[^>]*?\ssrc=)(["'])([^"']+)\2/gi, (m, pre, q, ref) => {
    const uri = embed(ref);
    return uri ? `${pre}${q}${uri}${q}` : m;
  });
  return html.replace(/url\((["']?)([^"')]+)\1\)/gi, (m, q, ref) => {
    const uri = embed(ref);
    return uri ? `url("${uri}")` : m;
  });
}

// every page in a publish shares one salt (so one key), each with its own IV,
// so unlocking one case study unlocks them all on that device
function lock(plaintext, title, key, salt) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  const payload = JSON.stringify({ v: 1, iterations: ITERATIONS,
    salt: salt.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') });
  return fs.readFileSync(path.join(__dirname, 'locked-template.html'), 'utf8')
    .split('{{TITLE}}').join(escapeHtml(title))
    .replace('{{PAYLOAD}}', () => payload);
}

// the index lists every locked page by its lock-screen title, which is already public
function buildIndex() {
  if (!fs.existsSync(OUT_ROOT)) return 0;
  const items = fs.readdirSync(OUT_ROOT)
    .filter(n => fs.existsSync(path.join(OUT_ROOT, n, 'index.html')))
    .map(slug => {
      const page = fs.readFileSync(path.join(OUT_ROOT, slug, 'index.html'), 'utf8');
      return { slug, title: (page.match(/<h1>([^<]*)<\/h1>/) || [, slug])[1] };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
  const list = items.map(i =>
    `    <a class="item" href="/case-studies/${i.slug}/"><span>${i.title}</span><span class="arrow">&rarr;</span></a>`).join('\n');
  const html = fs.readFileSync(path.join(__dirname, 'case-studies-index.html'), 'utf8')
    .replace('{{ITEMS}}', () => list || '    <p class="empty">Nothing here yet.</p>');
  fs.writeFileSync(path.join(OUT_ROOT, 'index.html'), html);
  return items.length;
}

// renders one draft to a temp file outside the repo and opens it; nothing is encrypted or published
function preview(slug) {
  const dir = path.join(SRC_ROOT, slug || '');
  const md = path.join(dir, 'index.md');
  if (!slug || !fs.existsSync(md)) die(`No draft at ${md}`);
  const { html } = renderMarkdown(fs.readFileSync(md, 'utf8'), slug);
  const out = path.join(os.tmpdir(), 'case-study-preview', `${slug}.html`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, inlineAssets(html, dir, w => console.log(`  ! ${w}`)));
  console.log(`Preview: ${out}`);
  if (process.platform === 'darwin' && !process.env.NO_OPEN) execFileSync('open', [out]);
}

function git(...args) {
  return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

(async () => {
  if (INDEX_ONLY) return console.log(`Index rebuilt with ${buildIndex()} case studies (not pushed).`);
  if (PREVIEW) return preview(PREVIEW);

  if (SRC_ROOT === REPO || SRC_ROOT.startsWith(REPO + path.sep)) {
    die('Refusing: the source folder is inside the site repo, which is public on GitHub.');
  }
  if (!fs.existsSync(SRC_ROOT)) die(`No source folder at ${SRC_ROOT}`);

  const studies = fs.readdirSync(SRC_ROOT, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^[a-z0-9-]+$/.test(d.name))
    .map(d => ({ slug: d.name, dir: path.join(SRC_ROOT, d.name) }))
    .filter(s => fs.existsSync(path.join(s.dir, 'index.md')) || fs.existsSync(path.join(s.dir, 'index.html')));
  if (!studies.length) die(`No case studies found in ${SRC_ROOT} (each needs a lowercase-dashed folder with index.md)`);

  console.log(`Found ${studies.length}: ${studies.map(s => s.slug).join(', ')}`);

  const password = process.env.CASE_STUDY_PASSWORD || await askHidden('Password: ');
  if (!process.env.CASE_STUDY_PASSWORD) {
    const again = await askHidden('Confirm password: ');
    if (again !== password) die('Passwords did not match. Nothing was written.');
  }
  if (password.length < 20) console.warn('Warning: passwords under 20 characters can be guessed offline. Use 5-6 random words.');
  const salt = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');

  for (const s of studies) {
    const warnings = [];
    const mdFile = path.join(s.dir, 'index.md');
    let title, html;
    if (fs.existsSync(mdFile)) {
      ({ title, html } = renderMarkdown(fs.readFileSync(mdFile, 'utf8'), s.slug));
    } else {
      html = fs.readFileSync(path.join(s.dir, 'index.html'), 'utf8');
      title = (html.match(/<title>([^<]*)<\/title>/i) || [, s.slug])[1];
    }
    html = inlineAssets(html, s.dir, w => warnings.push(w));
    const out = lock(html, title, key, salt);
    fs.mkdirSync(path.join(OUT_ROOT, s.slug), { recursive: true });
    fs.writeFileSync(path.join(OUT_ROOT, s.slug, 'index.html'), out);
    console.log(`  locked  /case-studies/${s.slug}  (${Math.round(out.length / 1024)} KB)`);
    warnings.forEach(w => console.log(`          ! ${w}`));
  }

  console.log(`  index   /case-studies/  (${buildIndex()} listed)`);

  // locked pages whose source folder is gone are left alone; say so
  if (fs.existsSync(OUT_ROOT)) {
    const slugs = new Set(studies.map(s => s.slug));
    fs.readdirSync(OUT_ROOT).filter(n => !slugs.has(n) && n !== 'index.html' && fs.statSync(path.join(OUT_ROOT, n)).isDirectory())
      .forEach(n => console.log(`  note: case-studies/${n} has no source folder anymore. Delete it with: rm -r case-studies/${n}`));
  }

  if (!PUSH) return console.log('\nBuilt. Skipped git (--no-push).');
  git('add', '--all', 'case-studies');
  if (!git('status', '--porcelain', 'case-studies').trim()) return console.log('\nNo changes to publish.');
  git('commit', '-m', 'case studies: update locked pages', '--', 'case-studies');
  console.log('\nPushing to GitHub…');
  git('push', 'origin', 'HEAD');
  console.log('Published. Live on alexturney.com in a minute or two.');
})();
