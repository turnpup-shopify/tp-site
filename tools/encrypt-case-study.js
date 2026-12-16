#!/usr/bin/env node
// Encrypts a private case study into a password-locked page for the public site.
//
// The readable source lives OUTSIDE this repo. Only ciphertext is written here.
// The password is the key: it is never stored, printed, or written anywhere.
//
// usage: node tools/encrypt-case-study.js <source-folder> <slug>
//   <source-folder>  folder with an index.html (+ any images it references)
//   <slug>           output goes to case-studies/<slug>/index.html
//
// Images referenced as <img src="..."> or url(...) with relative paths are
// embedded inside the encrypted page, so they are locked too.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

const ITERATIONS = 600000; // PBKDF2-SHA256, slows down password guessing
const REPO = path.resolve(__dirname, '..');
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4' };

function die(msg) { console.error('\n' + msg); process.exit(1); }

function askHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

// swap relative image paths for data URIs so images live inside the ciphertext
function inlineAssets(html, dir) {
  const embed = (ref) => {
    if (/^(https?:|data:|\/\/|#)/.test(ref)) return null;
    const file = path.resolve(dir, decodeURI(ref.split(/[?#]/)[0]));
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type || !fs.existsSync(file)) return null;
    return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
  };
  html = html.replace(/(<(?:img|source|video)[^>]*?\ssrc=)(["'])([^"']+)\2/gi, (m, pre, q, ref) => {
    const uri = embed(ref);
    return uri ? `${pre}${q}${uri}${q}` : m;
  });
  html = html.replace(/url\((["']?)([^"')]+)\1\)/gi, (m, q, ref) => {
    const uri = embed(ref);
    return uri ? `url("${uri}")` : m;
  });
  return html;
}

(async () => {
  const [srcArg, slug] = process.argv.slice(2);
  if (!srcArg || !slug) die('usage: node tools/encrypt-case-study.js <source-folder> <slug>');
  if (!/^[a-z0-9-]+$/.test(slug)) die('slug must be lowercase letters, numbers, and dashes');

  const srcDir = path.resolve(srcArg);
  if (srcDir === REPO || srcDir.startsWith(REPO + path.sep)) {
    die('Refusing: the source folder is inside the site repo, which is public on GitHub.\nKeep readable case studies outside the repo.');
  }
  const srcFile = path.join(srcDir, 'index.html');
  if (!fs.existsSync(srcFile)) die(`No index.html in ${srcDir}`);

  const plaintext = inlineAssets(fs.readFileSync(srcFile, 'utf8'), srcDir);
  const title = (plaintext.match(/<title>([^<]*)<\/title>/i) || [, 'Case Study'])[1];

  const password = process.env.CASE_STUDY_PASSWORD || await askHidden('Password: ');
  if (!process.env.CASE_STUDY_PASSWORD) {
    const again = await askHidden('Confirm password: ');
    if (again !== password) die('Passwords did not match. Nothing was written.');
  }
  if (password.length < 20) {
    console.warn('Warning: passwords under 20 characters can be guessed offline. Use 5-6 random words.');
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);

  const payload = JSON.stringify({
    v: 1, iterations: ITERATIONS,
    salt: salt.toString('base64'), iv: iv.toString('base64'), data: ciphertext.toString('base64')
  });

  const template = fs.readFileSync(path.join(__dirname, 'locked-template.html'), 'utf8');
  const out = template
    .split('{{TITLE}}').join(title.replace(/[<>&"]/g, ''))
    .replace('{{PAYLOAD}}', () => payload);

  const outDir = path.join(REPO, 'case-studies', slug);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), out);
  console.log(`Locked page written to case-studies/${slug}/index.html (${Math.round(out.length / 1024)} KB)`);
})();
