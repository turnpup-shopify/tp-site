// Everything shown here must carry BASE_TAG in Cloudinary. The filter chips are
// extra tags on those same images. Cloudinary's list endpoint (Settings → Security →
// uncheck "Resource list") returns one JSON file per tag, so each chip is one fetch.
// ?cloud=demo&base=sample overrides these for testing against another account.
// Defaults are the /mood board; another page sets window.BOARD before this script
// to reuse it with its own base tag and chips (see /abt).
const CONFIG = Object.assign({
  cloudName: "csu3pm6x",
  uploadPreset: "mood_uploads_7k2q",   // unsigned preset; give it the base tag + a folder in Cloudinary
  maxBytes: 10 * 1024 * 1024,
  tagApi: "https://mood-tags.turnee5.workers.dev",   // URL of the Cloudflare Worker in mood/tag-worker.js; enables tag editing with ?edit
  baseTag: "mood",
  tags: ["color", "type", "space", "texture", "light", "people", "objects"],
  batch: 24,
  labels: {},            // tag -> chip text, when the tag itself isn't the nicest label
  showEmptyTags: false,  // true keeps every chip in the bar even before any image has that tag
  anyTag: false,         // true shows every image carrying any of the tags, so no base tag is needed
  hideTags: [],          // tags never offered as chips here (e.g. another board's base tag)
  fixedTags: false       // true: only CONFIG.tags, edited from a Tags ▾ menu in the lightbox (no ?edit, no new tags)
}, window.BOARD || {});
const label = (tag) => CONFIG.labels[tag] || tag;

// Cloudinary effects applied on the fly to every image URL
const LOOKS = {
  original: { label: "Original", fx: "" },
  mono:     { label: "Mono",     fx: "e_grayscale" },
  warm:     { label: "Warm",     fx: "e_sepia:45" },
  duo:      { label: "Duo",      fx: "e_grayscale/e_tint:85:0b0c2a:ff5a8a" }
};
const ORDERS = { shuffle: "Shuffle", new: "Newest" };

const params = new URLSearchParams(location.search);
const CLOUD = params.get("cloud") || CONFIG.cloudName;
const PRESET = params.get("preset") || CONFIG.uploadPreset;
const BASE = params.get("base") || CONFIG.baseTag;
const EDIT = params.has("edit") && !!CONFIG.tagApi && !CONFIG.fixedTags;

// chips: CONFIG.tags first, then any other tag the Worker knows that's on an image here
const TAG_NAME = /^[a-z0-9_-]{1,40}$/;   // same rule as the Worker
const state = {
  tags: [...CONFIG.tags],
  active: new Set((params.get("tags") || "").split(",").filter(Boolean)),
  look: LOOKS[params.get("look")] ? params.get("look") : "original",
  order: ORDERS[params.get("order")] ? params.get("order") : "shuffle",
  lists: {},      // tag -> Map(public_id -> resource), or null if that tag failed
  items: [],      // current filtered + ordered list
  shown: 0,       // how many of items have been placed (can exceed items.length in endless loop)
  cols: [],
  colH: [],
  lbIndex: -1
};

const $ = (id) => document.getElementById(id);
const grid = $("grid"), msg = $("msg");

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}

function imgUrl(r, w) {
  const fx = LOOKS[state.look].fx;
  const t = [fx, `c_limit,w_${w},f_auto,q_auto`].filter(Boolean).join("/");
  const id = r.public_id.split("/").map(encodeURIComponent).join("/");
  return `https://res.cloudinary.com/${CLOUD}/image/upload/${t}/v${r.version}/${id}.${r.format}`;
}

async function fetchList(tag) {
  const res = await fetch(`https://res.cloudinary.com/${CLOUD}/image/list/${encodeURIComponent(tag)}.json`);
  if (res.status === 404) return new Map();   // no images carry this tag yet
  if (!res.ok) { const e = new Error(res.status); e.status = res.status; throw e; }
  const { resources } = await res.json();
  return new Map(resources.map((r) => [r.public_id, r]));
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function syncUrl() {
  const p = new URLSearchParams();
  if (params.get("cloud")) p.set("cloud", CLOUD);
  if (params.get("base")) p.set("base", BASE);
  if (params.get("preset")) p.set("preset", PRESET);
  if (params.has("edit")) p.set("edit", "");
  if (state.active.size) p.set("tags", [...state.active].join(","));
  if (state.look !== "original") p.set("look", state.look);
  if (state.order !== "shuffle") p.set("order", state.order);
  const qs = p.toString().replace(/edit=(&|$)/, "edit$1");
  history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
}

/* ---------- controls ---------- */

function renderSeg(host, options, current, onPick) {
  host.textContent = "";
  for (const [key, label] of Object.entries(options)) {
    const b = el("button", { type: "button" }, typeof label === "string" ? label : label.label);
    if (key === current) b.className = "on";
    b.onclick = () => onPick(key);
    host.appendChild(b);
  }
}

function renderControls() {
  renderSeg($("looks"), LOOKS, state.look, (k) => { state.look = k; rebuild(false); });
  renderSeg($("order"), ORDERS, state.order, (k) => { state.order = k; rebuild(true); });

  const chips = $("chips");
  chips.textContent = "";
  const all = el("button", { type: "button", class: "pill" + (state.active.size ? "" : " on") }, "All");
  all.onclick = () => { state.active.clear(); rebuild(true); };
  chips.appendChild(all);

  for (const tag of state.tags) {
    const list = state.lists[tag];
    const n = list && state.lists[BASE] ? [...list.keys()].filter((id) => state.lists[BASE].has(id)).length : 0;
    const keep = CONFIG.showEmptyTags && CONFIG.tags.includes(tag);
    if (!n && !state.active.has(tag) && !keep) continue;   // hide tags with nothing in them
    const b = el("button", { type: "button", class: "pill" + (state.active.has(tag) ? " on" : "") }, label(tag));
    b.appendChild(el("span", { class: "ct" }, String(n)));
    b.onclick = () => {
      state.active.has(tag) ? state.active.delete(tag) : state.active.add(tag);
      rebuild(true);
    };
    chips.appendChild(b);
  }
}

/* ---------- grid ---------- */

function colCount() {
  const w = window.innerWidth;
  return w < 520 ? 2 : w < 900 ? 3 : w < 1300 ? 4 : 5;
}

function setupCols() {
  grid.textContent = "";
  state.cols = [];
  state.colH = [];
  for (let i = 0; i < colCount(); i++) {
    const c = el("div", { class: "col" });
    grid.appendChild(c);
    state.cols.push(c);
    state.colH.push(0);
  }
}

function tileWidth() {
  return Math.min(1000, Math.ceil((grid.clientWidth / state.cols.length) * (window.devicePixelRatio || 1) / 100) * 100);
}

function placeTile(r, index) {
  const ratio = r.height / r.width || 1;
  const i = state.colH.indexOf(Math.min(...state.colH));
  state.colH[i] += ratio;

  const tile = el("button", { type: "button", class: "tile", "aria-label": "Open image" });
  tile.style.paddingTop = `${ratio * 100}%`;
  const img = el("img", { alt: "", loading: "lazy", decoding: "async", src: imgUrl(r, tileWidth()) });
  img.onload = () => img.classList.add("in");
  tile.appendChild(img);
  tile.onclick = () => openLightbox(index);
  state.cols[i].appendChild(tile);
}

function loadMore() {
  const n = state.items.length;
  if (!n) return;
  // Shuffle mode loops forever once the set is big enough to not feel repetitive
  const endless = state.order === "shuffle" && n >= 12;
  const stop = endless ? state.shown + CONFIG.batch : Math.min(n, state.shown + CONFIG.batch);
  for (; state.shown < stop; state.shown++) {
    const idx = state.shown % n;
    if (idx === 0 && state.shown > 0) shuffle(state.items);
    placeTile(state.items[idx], idx);
  }
  msg.textContent = "";
  if (!endless && state.shown >= n) msg.appendChild(el("div", { class: "end" }, "That’s everything"));
}

function filtered() {
  if (!state.lists[BASE]) return [];
  let ids = [...state.lists[BASE].keys()];
  for (const tag of state.active) {
    const list = state.lists[tag];
    ids = list ? ids.filter((id) => list.has(id)) : [];
  }
  return ids.map((id) => state.lists[BASE].get(id));
}

function rebuild(reorder) {
  syncUrl();
  renderControls();
  if (reorder || !state.items.length) {
    const items = filtered();
    state.items = state.order === "new"
      ? items.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      : shuffle(items);
  }
  const keep = reorder ? 0 : state.shown;
  state.shown = 0;
  setupCols();
  $("count").textContent = `${state.items.length} image${state.items.length === 1 ? "" : "s"}`;

  if (!state.items.length) {
    showState("Nothing here", "No images have all of the selected tags.");
    return;
  }
  // Re-place what was already on screen (look/resize changes), then keep scrolling
  const target = Math.max(keep, CONFIG.batch);
  let before;
  do { before = state.shown; loadMore(); } while (state.shown < target && state.shown > before);
  if (!reorder) return;
  window.scrollTo({ top: 0 });
}

function showState(title, body) {
  msg.textContent = "";
  const box = el("div", { class: "state" });
  box.appendChild(el("h2", {}, title));
  const p = el("p");
  p.innerHTML = body;   // only ever called with static strings below
  box.appendChild(p);
  msg.appendChild(box);
}

new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && state.items.length) loadMore();
}, { rootMargin: "1200px 0px" }).observe($("sentinel"));

let lastCols = colCount();
window.addEventListener("resize", () => {
  if (colCount() !== lastCols && state.items.length) { lastCols = colCount(); rebuild(false); }
});

/* ---------- lightbox ---------- */

function openLightbox(i) {
  state.lbIndex = i;
  const r = state.items[i];
  $("lb-img").src = imgUrl(r, 2000);
  $("lb-open").href = `https://res.cloudinary.com/${CLOUD}/image/upload/v${r.version}/${r.public_id.split("/").map(encodeURIComponent).join("/")}.${r.format}`;

  if ($("lb-menu")) $("lb-menu").open = false;
  renderLbTags(r);
  $("lb").classList.add("open");
  document.body.style.overflow = "hidden";
}

// We only know an image's tags from which lists it appears in
function renderLbTags(r) {
  const host = $("lb-tags");
  host.textContent = "";
  for (const tag of state.tags) {
    const has = !!state.lists[tag]?.has(r.public_id);
    if (!has && !EDIT) continue;
    const b = el("button", { type: "button", class: "pill" + (EDIT && has ? " on" : "") }, label(tag));
    b.onclick = EDIT
      ? () => toggleTag(r, tag, !has, b)
      : () => { closeLightbox(); state.active = new Set([tag]); rebuild(true); };
    host.appendChild(b);
  }
  if (CONFIG.fixedTags && CONFIG.tagApi) renderTagMenu(r);
  if (EDIT) {
    const add = el("button", { type: "button", class: "pill ghost" }, "+ New tag");
    add.onclick = () => { const t = askNewTag(); if (t) toggleTag(r, t, true, add); };
    host.appendChild(add);
  }
}

// fixedTags boards: a checklist of CONFIG.tags beside the lightbox tags (outside their scroller so it isn't clipped)
function renderTagMenu(r) {
  let menu = $("lb-menu");
  const wasOpen = !!menu?.open;
  if (!menu) {
    menu = el("details", { id: "lb-menu", class: "tagmenu" });
    $("lb-tags").after(menu);
  }
  menu.textContent = "";
  menu.open = wasOpen;
  menu.appendChild(el("summary", { class: "pill" }, "Tags ▾"));
  const list = el("div", { class: "tagmenu-list" });
  for (const tag of CONFIG.tags) {
    const row = el("label");
    const box = el("input", { type: "checkbox" });
    box.checked = !!state.lists[tag]?.has(r.public_id);
    box.onchange = () => toggleTag(r, tag, box.checked, box);
    row.append(box, label(tag));
    list.appendChild(row);
  }
  menu.appendChild(list);
}

// asks for a tag name, tidies it to the Worker's rule, and adds it to this board's list
function askNewTag() {
  const raw = prompt("New tag (letters, numbers, - or _)");
  if (!raw) return null;
  const t = raw.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  if (!TAG_NAME.test(t)) { alert("Use letters, numbers, - or _"); return null; }
  if (!state.tags.includes(t)) state.tags.push(t);
  return t;
}

function passphrase() {
  let p = null;
  try { p = localStorage.getItem("mood-pass"); } catch {}
  if (!p) {
    p = prompt("Passphrase for editing tags");
    if (p) try { localStorage.setItem("mood-pass", p); } catch {}
  }
  return p;
}

// A wrong passphrase is forgotten, so the next tap on a tag asks again
async function toggleTag(r, tag, on, btn) {
  const pass = passphrase();
  if (!pass) { if (state.items[state.lbIndex] === r) renderLbTags(r); return; }
  btn.disabled = true;
  btn.style.opacity = ".5";
  try {
    const res = await fetch(CONFIG.tagApi, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Passphrase": pass },
      body: JSON.stringify({ public_id: r.public_id, [on ? "add" : "remove"]: [tag] })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      try { localStorage.removeItem("mood-pass"); } catch {}
      throw new Error("wrong passphrase. Tap the tag again to re-enter it.");
    }
    if (!res.ok) throw new Error(data.error || res.status);
    // Mirror Cloudinary's answer locally; the public lists take ~60s to catch up
    for (const t of state.tags) {
      if (!state.lists[t]) state.lists[t] = new Map();
      data.tags.includes(t) ? state.lists[t].set(r.public_id, r) : state.lists[t].delete(r.public_id);
    }
  } catch (err) {
    alert(`Couldn’t update tags: ${err.message}`);
  }
  btn.disabled = false;
  btn.style.opacity = "";
  if (state.items[state.lbIndex] === r) renderLbTags(r);
  renderControls();
}

function closeLightbox() {
  $("lb").classList.remove("open");
  $("lb-img").removeAttribute("src");
  document.body.style.overflow = "";
  state.lbIndex = -1;
}

function stepLightbox(d) {
  const n = state.items.length;
  openLightbox((state.lbIndex + d + n) % n);
}

$("lb-close").onclick = closeLightbox;
// a click anywhere else closes the Tags ▾ menu
document.addEventListener("click", (e) => {
  const menu = $("lb-menu");
  if (menu?.open && !menu.contains(e.target)) menu.open = false;
});
$("lb-prev").onclick = () => stepLightbox(-1);
$("lb-next").onclick = () => stepLightbox(1);
$("lb").addEventListener("click", (e) => { if (e.target.classList.contains("lb-stage")) closeLightbox(); });
document.addEventListener("keydown", (e) => {
  if (state.lbIndex < 0) return;
  if (e.key === "Escape") closeLightbox();
  if (e.key === "ArrowLeft") stepLightbox(-1);
  if (e.key === "ArrowRight") stepLightbox(1);
});

/* ---------- upload ---------- */

const up = { files: [], tags: new Set(), busy: false };

function openUpload() {
  up.tags = new Set(state.active);   // default to whatever filter you're looking at
  renderUpTags();
  $("up").classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeUpload() {
  if (up.busy) return;
  $("up").classList.remove("open");
  document.body.style.overflow = "";
  up.files.forEach((f) => URL.revokeObjectURL(f.preview));
  up.files = [];
  $("queue").textContent = "";
  $("up-note").textContent = "";
  syncGo();
}

function renderUpTags() {
  const host = $("up-tags");
  host.textContent = "";
  for (const tag of state.tags) {
    const b = el("button", { type: "button", class: "pill" + (up.tags.has(tag) ? " on" : "") }, label(tag));
    b.onclick = () => { up.tags.has(tag) ? up.tags.delete(tag) : up.tags.add(tag); renderUpTags(); };
    host.appendChild(b);
  }
  if (!CONFIG.fixedTags) {
    const add = el("button", { type: "button", class: "pill ghost" }, "+ New tag");
    add.onclick = () => { const t = askNewTag(); if (t) { up.tags.add(t); renderUpTags(); } };
    host.appendChild(add);
  }
  syncGo();
}

function syncGo() {
  const pending = up.files.filter((f) => f.status === "ready").length;
  // with anyTag, an upload with no tag would never show on the board
  const needsTag = CONFIG.anyTag && !up.tags.size;
  $("up-go").disabled = up.busy || !pending || needsTag;
  $("up-go").textContent = up.busy ? "Uploading…" : needsTag && pending ? "Pick a tag" : pending > 1 ? `Upload ${pending}` : "Upload";
}

function addFiles(list) {
  for (const file of list) {
    if (!file.type.startsWith("image/")) continue;
    const f = { file, preview: URL.createObjectURL(file), status: "ready" };
    const node = el("div", { class: "q" });
    node.appendChild(el("img", { src: f.preview, alt: "" }));
    f.label = el("span", {}, file.name);
    node.appendChild(f.label);
    f.node = node;
    if (file.size > CONFIG.maxBytes) { f.status = "err"; node.className = "q err"; f.label.textContent = "Too big"; }
    $("queue").appendChild(node);
    up.files.push(f);
  }
  syncGo();
}

async function uploadOne(f) {
  const body = new FormData();
  body.append("file", f.file);
  body.append("upload_preset", PRESET);
  // The preset should add the base tag too; sending it here keeps things working if it doesn't
  body.append("tags", (CONFIG.anyTag ? [...up.tags] : [BASE, ...up.tags]).join(","));
  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`, { method: "POST", body });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "Upload failed");
  return data;
}

// The tag lists are cached ~60s, so put new uploads on the board straight away
function addToBoard(data) {
  const r = {
    public_id: data.public_id, version: data.version, format: data.format,
    width: data.width, height: data.height, type: "upload", created_at: data.created_at
  };
  const tags = data.tags?.length ? data.tags : [BASE, ...up.tags];
  if (!state.lists[BASE]) state.lists[BASE] = new Map();
  state.lists[BASE].set(r.public_id, r);
  for (const t of tags) {
    if (t !== BASE && !state.tags.includes(t)) continue;
    if (!state.lists[t]) state.lists[t] = new Map();
    state.lists[t].set(r.public_id, r);
  }
  if ([...state.active].every((t) => tags.includes(t))) state.items.unshift(r);
}

async function runUpload() {
  if (PRESET === "YOUR_PRESET_NAME" || CLOUD === "YOUR_CLOUD_NAME") {
    $("up-note").textContent = "Set cloudName and uploadPreset in /mood/board.js first.";
    return;
  }
  up.busy = true;
  syncGo();
  let ok = 0;
  for (const f of up.files.filter((x) => x.status === "ready")) {
    f.status = "busy"; f.node.className = "q busy"; f.label.textContent = "Uploading…";
    try {
      addToBoard(await uploadOne(f));
      f.status = "done"; f.node.className = "q done"; f.label.textContent = "Added";
      ok++;
    } catch (err) {
      f.status = "err"; f.node.className = "q err"; f.label.textContent = err.message;
    }
  }
  up.busy = false;
  syncGo();
  const failed = up.files.filter((f) => f.status === "err").length;
  $("up-note").textContent = failed ? `${ok} added, ${failed} failed.` : `${ok} added.`;
  if (ok) {
    msg.textContent = "";
    rebuild(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (!failed) setTimeout(closeUpload, 700);
  }
}

$("add").onclick = openUpload;
$("up-close").onclick = closeUpload;
$("up").addEventListener("click", (e) => { if (e.target.id === "up") closeUpload(); });
$("up-go").onclick = runUpload;
$("up-file").onchange = (e) => { addFiles(e.target.files); e.target.value = ""; };
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
// Paste an image anywhere on the page to add it
document.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  if (!$("up").classList.contains("open")) openUpload();
  addFiles(files);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("up").classList.contains("open")) closeUpload(); });

/* ---------- boot ---------- */

async function boot() {
  if (CLOUD === "YOUR_CLOUD_NAME") {
    showState("Almost there", "Set <code>cloudName</code> in <code>/mood/board.js</code>, or try <code>?cloud=demo&amp;base=sample</code>.");
    return;
  }
  const loadFailed = (err) => showState(
    err.status === 401 ? "Resource list is locked" : "Couldn’t load images",
    err.status === 401
      ? "In Cloudinary, go to Settings → Security → Restricted image types and uncheck <code>Resource list</code>."
      : "Check the cloud name and try again."
  );
  const loadTags = () => Promise.all(CONFIG.tags.map(async (t) => {
    try { state.lists[t] = await fetchList(t); } catch (err) { state.lists[t] = null; return err; }
  }));
  const code = (t) => `<code>${t.replace(/[<>&]/g, "")}</code>`;

  if (CONFIG.anyTag) {
    // the board is every image in any tag list
    const errors = (await loadTags()).filter(Boolean);
    if (errors.length === CONFIG.tags.length) return loadFailed(errors[0]);
    state.lists[BASE] = new Map();
    for (const t of CONFIG.tags) state.lists[t]?.forEach((r, id) => state.lists[BASE].set(id, r));
  } else {
    try {
      state.lists[BASE] = await fetchList(BASE);
    } catch (err) {
      return loadFailed(err);
    }
  }
  if (!state.lists[BASE].size) {
    const tags = CONFIG.anyTag ? CONFIG.tags.map(code).join(", ") : code(BASE);
    showState("No images yet", `Tap <b>+ Add</b> to upload some, or tag images ${tags} in Cloudinary and they’ll show up here within a minute.`);
    return;
  }
  // Tag lists load in parallel; a failed tag just disappears from the chips
  if (!CONFIG.anyTag) await loadTags();
  await loadExtraTags();
  rebuild(true);
}

// Any other tag in the account that's on at least one image here becomes a chip too.
// Needs the Worker's GET (mood/tag-worker.js); without it the board keeps CONFIG.tags.
async function loadExtraTags() {
  if (!CONFIG.tagApi || CONFIG.fixedTags) return;
  let names = [];
  try {
    const res = await fetch(CONFIG.tagApi);
    if (!res.ok) return;
    names = (await res.json()).tags || [];
  } catch { return; }
  const skip = new Set([BASE, ...CONFIG.hideTags, ...state.tags]);
  const extra = names.filter((t) => TAG_NAME.test(t) && !skip.has(t)).slice(0, 80);
  await Promise.all(extra.map(async (t) => {
    try {
      const list = await fetchList(t);
      if ([...list.keys()].some((id) => state.lists[BASE].has(id))) { state.lists[t] = list; state.tags.push(t); }
    } catch {}
  }));
  const extras = state.tags.slice(CONFIG.tags.length).sort();
  state.tags = [...CONFIG.tags, ...extras];
}

renderControls();
boot();
