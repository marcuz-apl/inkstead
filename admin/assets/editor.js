// The post and page editor.
const $ = (id) => document.getElementById(id);
const state = JSON.parse($("start").textContent);
const section = `${state.kind}s`;
const text = $("body");
const fields = ["title", "slug", "tags", "imageAlt", "description", "body"];

// ---- Filling and reading the form -----------------------------------------
const pad = (n) => String(n).padStart(2, "0");
const localTime = (ms) => { if (!ms) return ""; const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
let image = "", keptDate = "", keptMs = null;

function fill(e) {
  for (const f of fields) if ($(f) && e[f] !== undefined) $(f).value = f === "tags" ? e.tags.join(", ") : e[f];
  if ($("date") && e.date !== undefined) { keptMs = e.date; keptDate = $("date").value = localTime(e.date); }
  if (e.image !== undefined) setImage(e.image);
  showChips();
}
const tagList = () => ($("tags")?.value || "").split(",").map((t) => t.trim()).filter(Boolean);
function read() {
  // The date box has no seconds, so send the exact old time unless it was changed.
  const typed = $("date")?.value || "";
  const date = !typed ? "" : typed === keptDate ? new Date(keptMs).toISOString() : new Date(typed).toISOString();
  return { title: $("title").value, slug: $("slug").value, date, tags: tagList(), image, imageAlt: $("imageAlt").value, description: $("description").value, body: text.value };
}
function setImage(url) {
  image = url;
  $("image-shown").hidden = $("image-clear").hidden = $("alt-row").hidden = !url;
  if (url) $("image-shown").src = url; else $("image-shown").removeAttribute("src");
}
function showChips() {
  const mine = tagList().map((t) => t.toLowerCase());
  for (const chip of $("chips")?.children || []) chip.setAttribute("aria-pressed", mine.includes(chip.textContent.toLowerCase()));
}

// ---- Unsaved changes ------------------------------------------------------
let clean = "", leaving = false, offered = false; // offered: text from the last visit is waiting for an answer
const snapshot = () => JSON.stringify(read());
const dirty = () => snapshot() !== clean;
const backupKey = () => `anotes:${state.kind}:${state.slug}`;
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } }, remove: (k) => { try { localStorage.removeItem(k); } catch { /* blocked */ } } };

let timer;
function changed() {
  const words = (text.value.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  $("words").textContent = `${words} word${words === 1 ? "" : "s"}`;
  $("saved").textContent = dirty() ? "Not saved yet" : state.slug ? "Saved" : "";
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (dirty()) store.set(backupKey(), JSON.stringify({ hash: state.hash, value: read() })); else if (!offered) store.remove(backupKey());
    preview();
  }, 300);
}
addEventListener("beforeunload", (e) => { if (!leaving && dirty()) e.preventDefault(); });

function banner(message, ...buttons) {
  $("banner").hidden = !message;
  $("banner").replaceChildren(message || "", ...buttons.map(([label, run]) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.onclick = run; return b; }));
}

// ---- Saving ---------------------------------------------------------------
function showState() {
  const { slug, draft } = state;
  $("publish").textContent = slug && !draft ? "Update" : "Publish";
  $("save").hidden = !!slug && !draft;
  $("unpublish").hidden = !slug || draft;
  $("trash").hidden = !slug;
  $("history").hidden = !slug;
  $("view").hidden = !slug;
  const live = !draft && !(state.kind === "post" && state.date > Date.now());
  $("view").href = live ? `/${encodeURIComponent(slug)}/` : `/admin/${section}/view/${encodeURIComponent(slug)}`;
  $("state").textContent = !slug ? "Not saved yet" : draft ? "Draft: only you can see it" : live ? "Published" : `Scheduled for ${new Date(state.date).toLocaleString()}`;
}

let saving = false;
async function save(draft, overwrite = false) {
  if (saving) return;
  if (!$("title").value.trim()) { banner("Give it a title first."); $("title").focus(); return; }
  saving = true;
  for (const id of ["publish", "save", "unpublish"]) $(id).disabled = true;
  $("saved").textContent = "Saving…";
  const sent = read(), was = snapshot();
  try {
    const done = await request(`/admin/api/save/${state.kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...sent, oldSlug: state.slug, hash: state.hash, draft, overwrite }) });
    store.remove(backupKey());
    const untouched = snapshot() === was;
    Object.assign(state, { slug: done.slug, hash: done.hash, draft: done.draft, date: done.date });
    if ($("slug").value === sent.slug) $("slug").value = done.slug;
    if ($("date") && $("date").value === localTime(sent.date && new Date(sent.date).getTime()) && (sent.date || !draft)) { keptMs = done.date; keptDate = $("date").value = localTime(done.date); }
    // Anything typed while it was being saved still counts as unsaved.
    clean = untouched ? snapshot() : JSON.stringify({ ...JSON.parse(was), slug: $("slug").value, date: read().date });
    history.replaceState(null, "", `/admin/${section}/edit/${encodeURIComponent(done.slug)}`);
    banner("");
    showState();
  } catch (e) {
    if (e.code === "changed") banner(e.message, ["Save mine anyway", () => save(draft, true)], ["Load the other version", () => { leaving = true; store.remove(backupKey()); location.reload(); }]);
    else if (e.code === "signed-out") banner("You were signed out. Your text is safe here: sign in on a new tab, then save again.", ["Sign in", () => open("/admin/login", "_blank")]);
    else banner(e.message);
  } finally {
    saving = false;
    for (const id of ["publish", "save", "unpublish"]) $(id).disabled = false;
    changed();
  }
}
$("publish").onclick = () => save(false);
$("save").onclick = () => save(true);
$("unpublish").onclick = () => { if (confirm("Take this off the blog and keep it as a draft?")) save(true); };
$("trash").onclick = () => {
  if (!confirm("Move this to the trash? You can restore it from there.")) return;
  leaving = true;
  store.remove(backupKey());
  $("trash-form").action = `/admin/${section}/trash/${encodeURIComponent(state.slug)}`;
  $("trash-form").submit();
};
$("editor").addEventListener("submit", (e) => e.preventDefault());

// ---- Preview --------------------------------------------------------------
const frame = $("preview");
let latest = 0;
async function preview() {
  if ($("panes").dataset.view === "write") return;
  const mine = ++latest;
  try {
    const { html } = await request("/admin/api/render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text.value }) });
    if (mine !== latest) return;
    const page = frame.contentDocument.getElementById("prose");
    if (page) { page.innerHTML = html; follow(); }
  } catch { /* the save button reports connection trouble */ }
}
const styles = JSON.parse($("styles").textContent).map((href) => `<link rel="stylesheet" href="${href}">`).join("");
frame.srcdoc = `<!doctype html><base target="_blank">${styles}<link rel="stylesheet" href="/custom.css"><body><div class="prose" id="prose"></div>`;
frame.addEventListener("load", preview);

// Keeps the preview roughly beside the text.
function follow() {
  const page = frame.contentDocument?.scrollingElement;
  if (page) page.scrollTop = (text.scrollTop / Math.max(1, text.scrollHeight - text.clientHeight)) * (page.scrollHeight - page.clientHeight);
}
text.addEventListener("scroll", follow);

function setView(view) {
  $("panes").dataset.view = view;
  for (const b of document.querySelectorAll("[data-view]")) if (b.tagName === "BUTTON") b.setAttribute("aria-pressed", b.dataset.view === view);
  store.set("anotes:view", view);
  preview();
}
for (const b of document.querySelectorAll("button[data-view]")) b.onclick = () => setView(b.dataset.view);

// ---- Formatting -----------------------------------------------------------
// insertText keeps Ctrl+Z working, which setting .value would not.
function put(from, to, value, selectFrom, selectTo = selectFrom) {
  text.focus();
  text.setSelectionRange(from, to);
  if (!(value ? document.execCommand("insertText", false, value) : from === to || document.execCommand("delete"))) { text.setRangeText(value, from, to, "end"); text.dispatchEvent(new Event("input", { bubbles: true })); }
  if (selectFrom !== undefined) text.setSelectionRange(selectFrom, selectTo);
}
function wrap(mark, sample) {
  const { selectionStart: a, selectionEnd: b, value } = text;
  const chosen = value.slice(a, b), n = mark.length;
  if (chosen && value.slice(a - n, a) === mark && value.slice(b, b + n) === mark) return put(a - n, b + n, chosen, a - n, b - n);
  put(a, b, mark + (chosen || sample) + mark, a + n, a + n + (chosen || sample).length);
}
function lines(change) {
  const { selectionStart: a, selectionEnd: b, value } = text;
  const from = value.lastIndexOf("\n", a - 1) + 1;
  const end = value.indexOf("\n", b);
  const to = end < 0 ? value.length : end;
  const result = change(value.slice(from, to).split("\n")).join("\n");
  put(from, to, result, from === to ? from + result.length : from, from + result.length);
}
const prefix = (mark, pattern) => lines((all) => (all.every((l) => pattern.test(l)) ? all.map((l) => l.replace(pattern, "")) : all.map((l, i) => (typeof mark === "function" ? mark(i) : mark) + l)));
function block(value, selectOffset = value.length, length = 0) {
  const { selectionStart: a, selectionEnd: b } = text;
  const before = text.value.slice(0, a), lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  put(a, b, `${lead}${value}\n`, a + lead.length + selectOffset, a + lead.length + selectOffset + length);
}
const chosen = () => text.value.slice(text.selectionStart, text.selectionEnd);
const tools = {
  bold: () => wrap("**", "bold text"),
  italic: () => wrap("*", "italic text"),
  heading: () => lines((all) => all.map((l) => (/^## /.test(l) ? l.replace(/^## /, "### ") : /^### /.test(l) ? l.replace(/^### /, "") : `## ${l.replace(/^#+ /, "")}`))),
  link: () => { const a = text.selectionStart, label = chosen() || "link text"; put(a, text.selectionEnd, `[${label}](https://)`, a + label.length + 3, a + label.length + 11); },
  image: () => pick(insertFile, "Insert an image or file", false),
  list: () => prefix("- ", /^[-*] /),
  numbers: () => prefix((i) => `${i + 1}. `, /^\d+\. /),
  quote: () => prefix("> ", /^> ?/),
  code: () => (/\n/.test(chosen()) || !chosen() ? block(`\`\`\`shell\n${chosen()}\n\`\`\``, 9, chosen().length) : wrap("`", "")),
  note: () => block(`> [!NOTE]\n> ${chosen().replace(/\n/g, "\n> ") || "Something worth knowing."}`),
  table: () => block("| Name | Value |\n| --- | --- |\n| one | two |"),
};
for (const b of document.querySelectorAll("[data-do]")) b.onclick = () => tools[b.dataset.do]();

addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "s") { e.preventDefault(); if (!document.querySelector("dialog[open]")) save(state.slug ? state.draft : true); }
  else if (document.activeElement === text && { b: 1, i: 1, k: 1 }[key] && !e.shiftKey) { e.preventDefault(); tools[{ b: "bold", i: "italic", k: "link" }[key]](); }
});
text.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || text.selectionStart !== text.selectionEnd) return;
  const a = text.selectionStart, from = text.value.lastIndexOf("\n", a - 1) + 1;
  const found = text.value.slice(from, a).match(/^(\s*)([-*]|\d+\.|>)( +)(.*)$/);
  if (!found) return;
  e.preventDefault();
  if (!found[4].trim()) return put(from, a, "\n"); // Enter on an empty item ends the list
  put(a, a, `\n${found[1]}${/\d/.test(found[2]) ? `${parseInt(found[2], 10) + 1}.` : found[2]}${found[3]}`);
});

// ---- Images ---------------------------------------------------------------
const markdownFor = (f) => (f.image ? `![](${f.url})` : `[${f.name}](${f.url})`);
function insertFile(f) { const a = text.selectionStart; put(a, text.selectionEnd, markdownFor(f), f.image ? a + 2 : a + markdownFor(f).length); }

async function dropIn(files) {
  for (const file of files) {
    const mark = `![Uploading ${file.name || "image"}…]()`;
    put(text.selectionStart, text.selectionEnd, mark);
    let result = "";
    try { result = markdownFor(await uploadFile(file)); } catch (e) { banner(`${file.name}: ${e.message}`); }
    const at = text.value.indexOf(mark);
    if (at >= 0) put(at, at + mark.length, result);
  }
}
text.addEventListener("paste", (e) => { const files = [...e.clipboardData.files]; if (files.length && !e.clipboardData.getData("text/plain")) { e.preventDefault(); dropIn(files); } });
text.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); dropIn([...e.dataTransfer.files]); } });

let onPick, onlyImages, library = [];
function showLibrary() {
  const q = $("picker-search").value.toLowerCase();
  $("picker-list").replaceChildren(...library.filter((f) => (f.image || !onlyImages) && f.name.toLowerCase().includes(q)).map((f) => {
    const li = document.createElement("li"), b = document.createElement("button"), name = document.createElement("p");
    b.type = "button"; b.className = "pick"; name.className = "name"; name.textContent = name.title = f.name;
    const face = document.createElement(f.image ? "img" : "span");
    if (f.image) { face.src = f.url; face.alt = ""; face.loading = "lazy"; } else { face.className = "file"; face.textContent = f.name.split(".").pop().toUpperCase(); }
    b.append(face, name);
    b.onclick = () => { $("picker").close(); onPick(f); };
    li.append(b);
    return li;
  }));
}
async function pick(then, title, images) {
  onPick = then; onlyImages = images;
  $("picker-title").textContent = title; $("picker-error").textContent = ""; $("picker-search").value = ""; $("picker-file").accept = images ? "image/*" : "";
  $("picker").showModal();
  try { library = await request("/admin/api/media"); showLibrary(); } catch (e) { $("picker-error").textContent = e.message; }
}
$("picker-search").oninput = showLibrary;
$("picker-file").onchange = async () => {
  const files = [...$("picker-file").files];
  $("picker-file").value = "";
  try {
    const added = [];
    for (const f of files) added.push(await uploadFile(f));
    if (added.length === 1 && (added[0].image || !onlyImages)) { $("picker").close(); onPick(added[0]); }
    else { library = await request("/admin/api/media"); showLibrary(); }
  } catch (e) { $("picker-error").textContent = e.message; }
};
$("image-pick").onclick = () => pick((f) => { setImage(f.url); changed(); }, "Choose the main image", true);
$("image-clear").onclick = () => { setImage(""); changed(); };

// ---- Earlier versions -----------------------------------------------------
$("history").onclick = async () => {
  $("versions-list").replaceChildren();
  $("versions").showModal();
  try {
    const list = await request(`/admin/api/versions/${state.kind}/${encodeURIComponent(state.slug)}`);
    $("versions-list").replaceChildren(...list.map((v, i) => {
      const li = document.createElement("li"), when = document.createElement("span"), b = document.createElement("button");
      when.className = "grow"; when.textContent = `${new Date(v.saved_at).toLocaleString()}${i ? "" : " (latest save)"}`;
      b.type = "button"; b.textContent = "Use this version";
      b.onclick = async () => {
        if (dirty() && !confirm("Replace the unsaved text in the editor?")) return;
        try { const e = await request(`/admin/api/version/${v.id}`); fill(e); $("versions").close(); changed(); banner("This earlier version is now in the editor. Save to keep it."); } catch (e) { alert(e.message); }
      };
      li.append(when, b);
      return li;
    }));
    if (!list.length) $("versions-list").textContent = "None yet. The first one is kept when you save.";
  } catch (e) { $("versions-list").textContent = e.message; }
};

// ---- Start ----------------------------------------------------------------
for (const chip of $("chips")?.children || []) chip.onclick = () => {
  const name = chip.textContent, mine = tagList(), has = mine.some((t) => t.toLowerCase() === name.toLowerCase());
  $("tags").value = (has ? mine.filter((t) => t.toLowerCase() !== name.toLowerCase()) : [...mine, name]).join(", ");
  showChips(); changed();
};
$("editor").addEventListener("input", () => { showChips(); changed(); });
fill(state);
clean = snapshot();
showState();
setView(store.get("anotes:view") || (innerWidth > 1100 ? "split" : "write"));
changed();
const backup = JSON.parse(store.get(backupKey()) || "null");
if (backup && JSON.stringify(backup.value) !== clean) {
  offered = true;
  banner("This browser has unsaved text from your last visit.",
    ["Bring it back", () => { offered = false; fill({ ...backup.value, date: backup.value.date ? new Date(backup.value.date).getTime() : null }); banner(""); changed(); }],
    ["Discard it", () => { offered = false; store.remove(backupKey()); banner(""); }]);
} else if (!state.slug) $("title").focus();
