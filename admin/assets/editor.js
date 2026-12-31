// The post and page editor.
const state = JSON.parse($("start").textContent);
const section = `${state.kind}s`;
const text = $("body");
const site = JSON.parse($("about-site").textContent);
const fields = ["title", "slug", "tags", "imageAlt", "imageCaption", "description", "seoTitle", "seoDescription", "canonical", "body"], checks = ["featured", "hideHeader", "commentsOff"];
let autoSlug = state.autoSlug; // the address follows the title until someone types one or publishes

// ---- Filling and reading the form -----------------------------------------
const pad = (n) => String(n).padStart(2, "0");
const localTime = (ms) => { if (!ms) return ""; const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
let image = "", keptDate = "", keptMs = null;

function fill(e) {
  for (const f of fields) if ($(f) && e[f] !== undefined) $(f).value = f === "tags" ? e.tags.join(", ") : e[f];
  for (const f of checks) if ($(f) && e[f] !== undefined) $(f).checked = e[f];
  if ($("date") && e.date !== undefined) { keptMs = e.date; keptDate = $("date").value = localTime(e.date); }
  if (e.image !== undefined) setImage(e.image);
  showChips();
}
const tagList = () => ($("tags")?.value || "").split(",").map((t) => t.trim()).filter(Boolean);
function read() {
  // The date box has no seconds, so send the exact old time unless it was changed.
  const typed = $("date")?.value || "";
  const date = !typed ? "" : typed === keptDate ? new Date(keptMs).toISOString() : new Date(typed).toISOString();
  const value = { date, image, ...(state.noHtml !== undefined && { noHtml: state.noHtml }) };
  for (const f of fields) if ($(f)) value[f] = f === "tags" ? tagList() : $(f).value;
  for (const f of checks) if ($(f)) value[f] = $(f).checked;
  return value;
}
function setImage(url) {
  image = url;
  $("image-shown").hidden = $("image-more").hidden = !url;
  $("image-pick").hidden = !!url;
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
const backupKey = () => `inkstead:${state.kind}:${state.slug}`;
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } }, remove: (k) => { try { localStorage.removeItem(k); } catch { /* blocked */ } } };

let timer, autoTimer, paused = false; // paused: a problem needs an answer before saving by itself again
function changed() {
  showResult();
  const words = (text.value.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  $("words").textContent = `${words} word${words === 1 ? "" : "s"}`;
  $("saved").textContent = dirty() ? "Not saved yet" : state.slug ? "Saved" : "";
  clearTimeout(autoTimer);
  if (state.draft && !offered && !paused && dirty() && $("title").value.trim()) autoTimer = setTimeout(() => save(true, { auto: true }), 2500);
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
const isLive = () => !!state.slug && !state.draft && !(state.kind === "post" && state.date > Date.now());
function showState() {
  const { slug, draft } = state, live = isLive();
  $("publish").textContent = slug && !draft ? "Update" : "Publish";
  $("save").hidden = !!slug && !draft;
  $("unpublish").hidden = !slug || draft;
  $("unpublish").textContent = live ? "Unpublish" : "Unschedule";
  $("trash").hidden = $("history").hidden = !slug;
  $("view").hidden = !live;
  $("view").href = `/${encodeURIComponent(slug)}/`;
  $("state").className = `state ${slug && !draft ? "scheduled" : "off"}`;
  $("state").textContent = !slug ? "New" : draft ? "Draft" : live ? "Published" : `Scheduled for ${new Date(state.date).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
}

let saving = null;
// Drafts are saved by themselves a moment after the typing stops. What is on the blog changes only when Update is pressed.
async function save(draft, { overwrite = false, auto = false } = {}) {
  if (saving) { await saving; if (auto) return false; }
  if (!$("title").value.trim()) { banner("Give it a title first."); $("title").focus(); return false; }
  clearTimeout(autoTimer);
  const work = send(draft, overwrite, auto);
  saving = work;
  try { return await work; } finally { saving = null; }
}
async function send(draft, overwrite, auto) {
  if (!auto) for (const id of ["publish", "save", "unpublish"]) $(id).disabled = true;
  $("saved").textContent = "Saving…";
  const sent = read(), was = snapshot();
  try {
    const done = await request(`/admin/api/save/${state.kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...sent, slug: autoSlug ? "" : sent.slug, oldSlug: state.slug, hash: state.hash, draft, overwrite, auto }) });
    store.remove(backupKey());
    const untouched = snapshot() === was;
    Object.assign(state, { slug: done.slug, hash: done.hash, draft: done.draft, date: done.date });
    if ($("slug").value === sent.slug) $("slug").value = done.slug;
    if (!done.draft) autoSlug = false;
    if ($("date") && $("date").value === localTime(sent.date && new Date(sent.date).getTime()) && (sent.date || !draft)) { keptMs = done.date; keptDate = $("date").value = localTime(done.date); }
    // Anything typed while it was being saved still counts as unsaved.
    clean = untouched ? snapshot() : JSON.stringify({ ...JSON.parse(was), slug: $("slug").value, date: read().date });
    history.replaceState(null, "", `/admin/${section}/edit/${encodeURIComponent(done.slug)}`);
    document.title = `${sent.title.trim()} · ${site.title}`;
    paused = false;
    banner("");
    showState();
    return true;
  } catch (e) {
    paused = true;
    if (e.code === "changed") banner(e.message, ["Save mine anyway", () => save(draft, { overwrite: true })], ["Load the other version", () => { leaving = true; store.remove(backupKey()); location.reload(); }]);
    else if (e.code === "signed-out") banner("You were signed out. Your text is safe here: sign in on a new tab, then save again.", ["Sign in", () => open("/admin/login", "_blank")]);
    else banner(e.message);
    return false;
  } finally {
    for (const id of ["publish", "save", "unpublish"]) $(id).disabled = false;
    changed();
  }
}
$("save").onclick = () => save(true);
$("unpublish").onclick = () => { if (confirm("Take this off the blog and keep it as a draft?")) save(true); };

// ---- Publishing -----------------------------------------------------------
const picked = () => document.querySelector("[name=when]:checked")?.value || "now";
function showReady() {
  const later = picked() === "later";
  if ($("ready-date")) $("ready-date").hidden = !later;
  $("ready-go").textContent = later ? "Schedule" : "Publish now";
  $("ready-error").textContent = "";
}
$("publish").onclick = () => {
  if (state.slug && !state.draft) return void save(false);
  if (!$("title").value.trim()) { banner("Give it a title first."); $("title").focus(); return; }
  const date = read().date, future = date && new Date(date) > new Date();
  const address = autoSlug ? state.slug : $("slug").value;
  $("ready-what").textContent = `“${$("title").value.trim()}” will be public${address ? ` at ${site.url}/${address}/` : ""}.`;
  const notes = [];
  if (!text.value.trim()) notes.push("There is no text yet.");
  if (state.kind === "post" && !tagList().length) notes.push("It has no tags.");
  const local = localPictures().length;
  if (local) notes.push(`${local === 1 ? "One picture is" : `${local} pictures are`} still on your computer, so readers won't see ${local === 1 ? "it" : "them"}.`);
  if (image && !$("imageAlt").value.trim()) notes.push("The main image has no description for people who can't see it.");
  if (!future && date) notes.push(`It will carry the date ${new Date(date).toLocaleDateString()}.`);
  $("ready-notes").replaceChildren(...notes.map((n) => Object.assign(document.createElement("li"), { textContent: n })));
  if ($("ready-date")) {
    document.querySelector(`[name=when][value=${future ? "later" : "now"}]`).checked = true;
    $("ready-date").value = localTime(future ? new Date(date).getTime() : Date.now() + 86_400_000);
  }
  showReady();
  $("ready").showModal();
};
for (const r of document.querySelectorAll("[name=when]")) r.onchange = showReady;
$("ready-go").onclick = async () => {
  if ($("ready-date")) {
    if (picked() === "later") {
      const at = new Date($("ready-date").value);
      if (!(at > new Date())) { $("ready-error").textContent = "Choose a moment in the future."; return; }
      $("date").value = localTime(at.getTime());
    } else if (read().date && new Date(read().date) > new Date()) $("date").value = "";
  }
  $("ready").close();
  if (!(await save(false))) return;
  const live = isLive(), url = `${site.url}/${encodeURIComponent(state.slug)}/`;
  $("published-title").textContent = live ? "It's published" : "It's scheduled";
  $("published-what").textContent = live ? url : `It appears by itself on ${new Date(state.date).toLocaleString([], { dateStyle: "long", timeStyle: "short" })}, as long as the blog is running then.`;
  $("published-view").hidden = $("published-copy").hidden = !live;
  $("published-view").href = `/${encodeURIComponent(state.slug)}/`;
  $("published-copy").dataset.copy = url;
  $("published").showModal();
};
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
    const { html } = await request("/admin/api/render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text.value, noHtml: state.noHtml }) });
    if (mine !== latest) return;
    const page = frame.contentDocument.getElementById("prose");
    if (page) { page.innerHTML = html; follow(); }
  } catch { /* the save button reports connection trouble */ }
}
frame.srcdoc = withLook(`<!doctype html><html><base target="_blank"><link rel="stylesheet" href="${site.style}"><link rel="stylesheet" href="/custom.css"><style>body { display: block; min-height: 0; padding: 1.25rem 1.5rem; }</style><body><div class="prose" id="prose"></div>`);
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
  store.set("inkstead:view", view);
  preview();
}
for (const b of document.querySelectorAll("button[data-view]")) b.onclick = () => setView(b.dataset.view);

// The whole page, with changes that aren't saved yet.
const draw = async (into, value) => { into.srcdoc = withLook((await request(`/admin/api/preview/${state.kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) })).html); };
$("see").onclick = async () => { $("full").showModal(); try { await draw($("full-frame"), read()); } catch (e) { $("full").close(); banner(e.message); } };
for (const b of document.querySelectorAll("[data-width]")) b.onclick = () => {
  $("full-frame").style.width = b.dataset.width;
  for (const other of document.querySelectorAll("[data-width]")) other.setAttribute("aria-pressed", other === b);
};

// How it would look as a search result.
function showResult() {
  const slug = $("slug").value || state.slug || "…";
  $("slug-shown").textContent = `${site.url.replace(/^https?:\/\//, "")}/${slug}/`;
  $("result-url").textContent = $("slug-shown").textContent;
  $("result-title").textContent = $("seoTitle").value || `${$("title").value || "Title"} · ${site.title}`;
  $("result-text").textContent = $("seoDescription").value || $("description").value || "The first lines of the text.";
  for (const [id, best] of [["seoTitle", 60], ["seoDescription", 155]]) $(`${id}-count`).textContent = `${$(id).value.length} characters. Up to about ${best} are usually shown.`;
}

function setSide(open) {
  $("editor").classList.toggle("no-side", !open);
  $("settings").setAttribute("aria-expanded", open);
  store.set("inkstead:side", open ? "yes" : "no");
}
$("settings").onclick = () => setSide($("editor").classList.contains("no-side"));

// ---- Formatting -----------------------------------------------------------
// insertText keeps Ctrl+Z working, which setting .value would not.
function put(from, to, value, selectFrom, selectTo = selectFrom) {
  text.focus();
  text.setSelectionRange(from, to);
  // Chrome needs many seconds for a very long text this way, so only that goes in directly.
  if (value.length > 60_000 || !(value ? document.execCommand("insertText", false, value) : from === to || document.execCommand("delete"))) { text.setRangeText(value, from, to, "end"); text.dispatchEvent(new Event("input", { bubbles: true })); }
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
  image: () => pick(insertFile, "Insert an image, video or file"),
  list: () => prefix("- ", /^[-*] /),
  numbers: () => prefix((i) => `${i + 1}. `, /^\d+\. /),
  quote: () => prefix("> ", /^> ?/),
  code: () => (/\n/.test(chosen()) || !chosen() ? block(`\`\`\`shell\n${chosen()}\n\`\`\``, 9, chosen().length) : wrap("`", "")),
  note: () => block(`> [!NOTE]\n> ${chosen().replace(/\n/g, "\n> ") || "Something worth knowing."}`),
  video: () => pick(insertFile, "Insert a video", "video", (address) => {
    const found = address.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})|vimeo\.com\/(?:video\/)?(\d+)/);
    if (found) block(`<iframe src="${found[1] ? `https://www.youtube-nocookie.com/embed/${found[1]}` : `https://player.vimeo.com/video/${found[2]}`}" title="Video" loading="lazy" allowfullscreen></iframe>`);
    return !!found;
  }),
  line: () => block("---"),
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
const markdownFor = (f) => (f.image ? `![](${f.url})` : f.video ? `<video controls preload="metadata" src="${f.url}"></video>` : `[${f.name}](${f.url})`);
function insertFile(f) { if (f.video) return block(markdownFor(f)); const a = text.selectionStart; put(a, text.selectionEnd, markdownFor(f), f.image ? a + 2 : a + markdownFor(f).length); }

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
const isMarkdown = (file) => /\.(md|markdown|mdown|mkd)$/i.test(file.name || "");
// The text of .md files goes into the text; everything else is uploaded.
async function takeFiles(files) {
  for (const file of files.filter(isMarkdown)) {
    const start = text.selectionStart, value = (await file.text()).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    put(start, text.selectionEnd, value);
    await arrived(start);
  }
  const others = files.filter((f) => !isMarkdown(f));
  if (others.length) await dropIn(others);
}
text.addEventListener("paste", (e) => {
  const files = [...e.clipboardData.files], start = text.selectionStart;
  if (files.length && !e.clipboardData.getData("text/plain")) { e.preventDefault(); takeFiles(files); }
  else setTimeout(() => arrived(start)); // the browser pastes the plain text, exactly as it was copied
});
text.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); takeFiles([...e.dataTransfer.files]); } });

// ---- A whole Markdown file ------------------------------------------------
const names = { title: "Title", date: "Date", tags: "Tags", description: "Summary", slug: "Address", image: "Main image", imageAlt: "What the image shows", imageCaption: "Caption", seoTitle: "Title for search engines", seoDescription: "Description for search engines", canonical: "Original address" };
const onWeb = (url) => /^(https?:)?\/\//i.test(url) || /^\/content\//.test(url);
// A date without a time means that day everywhere, so it gets the middle of the day.
const dateOf = (value) => { const day = value.match(/^(\d{4})-(\d\d?)-(\d\d?)$/), at = day ? new Date(day[1], day[2] - 1, day[3], 12) : new Date(value); return Number.isNaN(at.getTime()) ? null : at; };

// Something was pasted at "start". When it is the beginning of the text, its top may name a title, a date and so on.
async function arrived(start) {
  lookForPictures();
  if (text.value.slice(0, start).trim() || !/^\s*(---[ \t]*\n|#[ \t]|\S[^\n]*\n=+[ \t]*(\n|$))/.test(text.value)) return;
  const source = text.value;
  let top;
  try { top = await request("/admin/api/read-markdown", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: source }) }); } catch { return; } // the text is there; this is only a help
  if (text.value !== source || document.querySelector("dialog[open]")) return;
  if (top.error) return banner(`The lines between --- at the top couldn't be read: ${top.error}. They are still in the text.`);
  const now = read(), rows = [];
  for (const [field, value] of Object.entries(top.found)) {
    if (field === "image" ? !onWeb(value) : !$(field)) continue;
    const at = field === "date" ? dateOf(value) : null;
    if (field === "date" && !at) continue;
    const shown = field === "tags" ? value.join(", ") : at ? at.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : value;
    const own = field === "slug" && autoSlug ? "" : field === "tags" ? now.tags.join(", ") : field === "date" ? (now.date ? new Date(now.date).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "") : now[field] || "";
    if (own !== shown) rows.push({ field, value: at || value, shown, own });
  }
  // Nothing to choose, but the lines still don't belong in the text.
  if (!rows.length && top.body === source) return;
  $("top-list").replaceChildren(...rows.map((r) => {
    const li = document.createElement("li"), label = document.createElement("label"), box = document.createElement("input"), what = document.createElement("span"), hint = document.createElement("span");
    label.className = "check"; box.type = "checkbox"; box.checked = !r.own; r.box = box;
    what.className = "grow"; what.append(Object.assign(document.createElement("strong"), { textContent: names[r.field] }), ` ${r.shown}`);
    if (r.own) { hint.className = "hint"; hint.textContent = `Replaces: ${r.own}`; what.append(hint); }
    label.append(box, what); li.append(label);
    return li;
  }));
  $("top-list").hidden = !rows.length;
  $("top-ignored").textContent = [!rows.length && "The fields already say the same, so the lines can simply leave the text.", top.ignored.length && `Not used here: ${top.ignored.join(", ")}.`].filter(Boolean).join(" ");
  $("top-use").textContent = rows.length ? "Use the ticked ones" : "Take them out of the text";
  $("top-use").onclick = () => {
    const chosen = rows.filter((r) => r.box.checked), title = rows.find((r) => r.field === "title");
    $("top").close();
    // What stays is the end of what is there, so only the top goes. The rest isn't touched, however long it is.
    const stays = top.fromHeading && title && !title.box.checked ? top.withHeading : top.body;
    put(0, text.value.length - stays.length, "", 0);
    for (const { field, value } of chosen) {
      if (field === "image") setImage(value);
      else if (field === "date") { keptMs = value.getTime(); keptDate = $("date").value = localTime(keptMs); }
      else { $(field).value = field === "tags" ? value.join(", ") : value; if (field === "slug") autoSlug = false; }
    }
    showChips(); changed(); lookForPictures();
  };
  $("top").showModal();
}

// Pictures that a file from this computer names by their place there. A reader couldn't see them.
function localPictures() {
  const plain = text.value.replace(/^(\s*)(`{3,}|~{3,})[\s\S]*?^\s*\2[^\S\n]*$/gm, "").replace(/`[^`\n]*`/g, ""), found = new Set();
  const add = (url) => { if (url && !onWeb(url) && !/^(data|blob|mailto):|^#/i.test(url)) found.add(url); };
  for (const m of plain.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))/g)) add(m[1] || m[2]);
  for (const m of plain.matchAll(/<(?:img|video|source)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  for (const m of plain.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*<?(\S+?)>?(?:\s|$)/gm)) if (/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(m[1])) add(m[1]);
  return [...found];
}
const nameOf = (url) => { let name = url.split(/[?#]/)[0].split(/[\\/]/).pop(); try { name = decodeURIComponent(name); } catch { /* a % that means itself */ } return name; };
function lookForPictures(note = "") {
  const local = localPictures(), list = [...new Set(local.map(nameOf))];
  $("pictures").hidden = !local.length;
  $("pictures").firstElementChild.textContent = `${note}${list.length === 1 ? "One picture is" : `${list.length} pictures are`} still on your computer, so readers won't see ${list.length === 1 ? "it" : "them"}: ${list.slice(0, 6).join(", ")}${list.length > 6 ? " …" : ""}`;
}
text.addEventListener("input", () => { if (!$("pictures").hidden) lookForPictures(); });
if ($("html-allow")) $("html-allow").onclick = () => { if (!confirm("Let the HTML in this post work? Only do this if you wrote it, since HTML can change what the page does.")) return; state.noHtml = false; $("html-note").hidden = true; changed(); };
$("pictures-later").onclick = () => { $("pictures").hidden = true; };
$("pictures-file").onchange = async () => {
  const files = [...$("pictures-file").files], local = localPictures(), missed = [];
  $("pictures-file").value = "";
  for (const file of files) {
    const refs = local.filter((url) => nameOf(url).toLowerCase() === file.name.toLowerCase());
    if (!refs.length) { missed.push(file.name); continue; }
    try {
      const { url } = await uploadFile(file);
      for (const ref of refs) for (let at = text.value.length; (at = text.value.lastIndexOf(ref, at - 1)) >= 0;) {
        // only where it is an address: after (, <, a quote or a colon
        if (/[(<"'\s]/.test(text.value[at - 1] || "") && /[)>"'\s?#]|^$/.test(text.value[at + ref.length] || "")) {
          const angled = text.value[at - 1] === "<" && text.value[at + ref.length] === ">";
          put(angled ? at - 1 : at, at + ref.length + (angled ? 1 : 0), url);
        }
        if (!at) break;
      }
    } catch (e) { missed.push(`${file.name}: ${e.message}`); }
  }
  changed();
  lookForPictures(missed.length ? `Not used, because no picture in the text has that name: ${missed.join(", ")}. ` : "");
};

$("image-pick").onclick = $("image-swap").onclick = () => pick((f) => { setImage(f.url); changed(); }, "Choose the main image", "image");
$("image-clear").onclick = () => { setImage(""); changed(); };

// ---- History --------------------------------------------------------------
$("history").onclick = async () => {
  $("versions-list").replaceChildren();
  $("version-use").disabled = true;
  $("version-frame").srcdoc = "";
  $("versions").showModal();
  try {
    const list = await request(`/admin/api/versions/${state.kind}/${encodeURIComponent(state.slug)}`);
    $("versions-list").replaceChildren(...list.map((v, i) => {
      const li = document.createElement("li"), b = document.createElement("button");
      b.type = "button";
      b.textContent = `${new Date(v.saved_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${i ? "" : " (latest)"}${v.auto ? ", saved by itself" : ""}`;
      b.onclick = async () => {
        for (const other of $("versions-list").querySelectorAll("button")) other.setAttribute("aria-pressed", other === b);
        try {
          const e = await request(`/admin/api/version/${v.id}`);
          await draw($("version-frame"), { ...e, date: e.date ? new Date(e.date).toISOString() : "" });
          $("version-use").disabled = false;
          $("version-use").onclick = () => {
            if (dirty() && !confirm("Replace the unsaved text in the editor?")) return;
            paused = true;
            fill(e);
            $("versions").close();
            changed();
            banner("This earlier version is now in the editor. Save to keep it.");
          };
        } catch (e) { alert(e.message); }
      };
      li.append(b);
      return li;
    }));
    if (!list.length) $("versions-list").textContent = "None yet. The first one is kept when you save.";
    $("versions-list").querySelector("button")?.click();
  } catch (e) { $("versions-list").textContent = e.message; }
};

// ---- Start ----------------------------------------------------------------
for (const chip of $("chips")?.children || []) chip.onclick = () => {
  const name = chip.textContent, mine = tagList(), has = mine.some((t) => t.toLowerCase() === name.toLowerCase());
  $("tags").value = (has ? mine.filter((t) => t.toLowerCase() !== name.toLowerCase()) : [...mine, name]).join(", ");
  showChips(); changed();
};
$("slug").addEventListener("input", () => { autoSlug = !$("slug").value.trim(); });
$("editor").addEventListener("input", () => { showChips(); changed(); });
$("title").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); text.focus(); } });
fill(state);
clean = snapshot();
showState();
setView(store.get("inkstead:view") === "split" ? "split" : "write");
setSide(innerWidth > 1000 && store.get("inkstead:side") !== "no");
changed();
const backup = JSON.parse(store.get(backupKey()) || "null");
if (backup && JSON.stringify(backup.value) !== clean) {
  offered = true;
  banner("This browser has unsaved text from your last visit.",
    ["Bring it back", () => { offered = false; fill({ ...backup.value, date: backup.value.date ? new Date(backup.value.date).getTime() : null }); banner(""); changed(); }],
    ["Discard it", () => { offered = false; store.remove(backupKey()); banner(""); }]);
} else if (!state.slug) $("title").focus();
