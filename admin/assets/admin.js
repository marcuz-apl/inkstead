// Small helpers used on every admin page.
const $ = (id) => document.getElementById(id);
async function request(url, options = {}) {
  let res;
  try { res = await fetch(url, options); } catch { throw new Error("The blog can't be reached. Check your connection."); }
  let data = {};
  try { data = await res.json(); } catch { /* an error page from a proxy */ }
  if (!res.ok) throw Object.assign(new Error(data.error || `Something went wrong (${res.status}).`), { code: data.code });
  return data;
}
const uploadFile = (file) => request(`/admin/api/upload?name=${encodeURIComponent(file.name || "image.png")}`, { method: "POST", body: file, headers: { "content-type": "application/octet-stream" } });

// A preview has no scripts of its own, so it is told which colours are in use here.
const withLook = (html) => html.replace("<html", () => `<html data-js${document.documentElement.dataset.look ? ` data-look="${document.documentElement.dataset.look}"` : ""}`);
document.addEventListener("submit", (e) => { const text = e.target.dataset.confirm; if (text && !confirm(text)) e.preventDefault(); });
document.addEventListener("change", (e) => { if ("autosubmit" in e.target.dataset) e.target.form.requestSubmit(); });
document.addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) {
    const icon = copy.classList.contains("icon"), before = copy.innerHTML; // an icon turns into a tick, a word into "Copied"
    if (copy.dataset.busy) return;
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
      copy.dataset.busy = "yes";
      if (icon) copy.querySelector("use").setAttribute("href", "#i-check"); else copy.textContent = "Copied";
      setTimeout(() => { copy.innerHTML = before; delete copy.dataset.busy; }, 1500);
    }
    catch { prompt("Copy this:", copy.dataset.copy); }
  }
  if (e.target.closest("[data-close]")) e.target.closest("dialog").close();
});

// Media page: upload with the button or by dropping files.
const upload = document.getElementById("upload");
if (upload) {
  const problem = document.getElementById("upload-error"), hint = document.getElementById("drop");
  const send = async (files) => {
    const failed = [];
    let n = 0;
    for (const file of files) {
      hint.textContent = `Uploading ${++n} of ${files.length}: ${file.name}`;
      try { await uploadFile(file); } catch (e) { failed.push(`${file.name}: ${e.message}`); }
    }
    if (!failed.length) return location.reload();
    problem.hidden = false;
    problem.textContent = failed.join(" ");
    hint.textContent = n > failed.length ? "The other files were uploaded. Reload the page to see them." : "";
  };
  upload.addEventListener("change", () => send([...upload.files]));
  addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("dropping"); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
  addEventListener("drop", (e) => { e.preventDefault(); document.body.classList.remove("dropping"); if (e.dataTransfer.files.length) send([...e.dataTransfer.files]); });
}

// Restore: send the file, show what is in it, and wait for a yes.
const restoreFile = $("restore-file");
if (restoreFile) {
  const box = $("restore"), state = $("restore-state"), before = state.textContent;
  let id = "", working = false;
  const say = (text, bad = false) => { state.textContent = text; state.classList.toggle("bad-text", bad); };
  restoreFile.addEventListener("change", async () => {
    const [file] = restoreFile.files;
    if (!file) return;
    restoreFile.disabled = true;
    say(`Reading ${file.name}…`);
    try {
      const found = await request("/admin/api/restore", { method: "POST", body: file, headers: { "content-type": "application/octet-stream" } });
      id = found.id;
      for (const cell of box.querySelectorAll("[data-from]")) cell.textContent = found[cell.dataset.from];
      $("restore-error").textContent = "";
      say(before);
      box.showModal();
    } catch (e) { say(e.message, true); }
    restoreFile.value = ""; restoreFile.disabled = false;
  });
  $("restore-go").onclick = async () => {
    working = $("restore-go").disabled = true;
    $("restore-go").textContent = "Restoring…";
    try { await request(`/admin/api/restore/${id}`, { method: "POST" }); id = ""; location.href = "/admin/settings/advanced?done=restored-blog"; }
    catch (e) { $("restore-error").textContent = e.message; $("restore-go").disabled = false; $("restore-go").textContent = "Restore"; }
    working = false;
  };
  box.addEventListener("cancel", (e) => { if (working) e.preventDefault(); });
  box.querySelector("[data-close]").addEventListener("click", (e) => { if (working) e.stopPropagation(); }); // a restore that runs can't be called back
  box.addEventListener("close", () => { if (id) { request(`/admin/api/restore/${id}/forget`, { method: "POST" }).catch(() => {}); id = ""; } });
}

// Small screens: the menu folds away.
const openMenu = (open) => { $("side-bar").classList.toggle("open", open); document.body.classList.toggle("menu-open", open); $("menu-button").setAttribute("aria-expanded", open); };
$("menu-button")?.addEventListener("click", () => openMenu(!$("side-bar").classList.contains("open")));
$("side-bar")?.addEventListener("click", (e) => { if (e.target.closest("a")) openMenu(false); }); // also when it leads to a card on this page
addEventListener("keydown", (e) => { if (e.key === "Escape" && $("side-bar")?.classList.contains("open") && !document.querySelector("dialog[open]")) { openMenu(false); $("menu-button").focus(); } });

// The menu of the user opens below their picture.
const who = $("who"), whoMenu = $("who-menu");
if (who) {
  whoMenu.addEventListener("toggle", (e) => {
    who.setAttribute("aria-expanded", e.newState === "open");
    if (e.newState !== "open") return;
    const at = who.getBoundingClientRect();
    whoMenu.style.left = `${Math.max(8, at.right - whoMenu.offsetWidth)}px`;
    whoMenu.style.top = `${at.bottom + 8}px`;
  });
  addEventListener("resize", () => whoMenu.hidePopover());
}

// A new password: the rules tick off while it is typed.
for (const box of document.querySelectorAll("[data-new-password]")) {
  const form = box.closest("form"), [first, again] = box.querySelectorAll("input"), user = form.elements.username, reveal = box.querySelector("[data-show]");
  const words = { varied: "Use at least 5 different characters.", own: "The password can't be the same as the user name.", same: "The two passwords are not the same." };
  const check = () => {
    const value = first.value, name = user.value.trim().toLowerCase();
    const met = { long: value.length >= 12, varied: new Set(value.toLowerCase()).size >= 5, own: !!value && value.toLowerCase() !== name, same: !!value && value === again.value };
    for (const li of box.querySelectorAll("[data-rule]")) li.classList.toggle("met", met[li.dataset.rule]);
    first.setCustomValidity(!value || (met.varied && met.own) ? "" : met.varied ? words.own : words.varied);
    again.setCustomValidity(!again.value || met.same ? "" : words.same);
  };
  form.addEventListener("input", check); check();
  reveal.hidden = false;
  reveal.onclick = () => {
    const on = first.type === "password";
    first.type = again.type = on ? "text" : "password";
    reveal.textContent = on ? "Hide" : "Show"; reveal.setAttribute("aria-pressed", on);
  };
  form.addEventListener("submit", () => { first.type = again.type = "password"; }); // or the browser wouldn't offer to save it
}

// Your profile: a window over the page you are on, which stays as it is.
const profile = $("profile");
if (profile) {
  const form = $("profile-form"), field = form.elements, state = $("profile-state");
  let saved = "", busy = false;
  const values = () => ({ authorName: field.authorName.value, authorSlug: field.authorSlug.value, authorBio: field.authorBio.value, authorImage: field.authorImage.value });
  const say = (text, bad = false) => { state.textContent = text; state.classList.toggle("bad-text", bad); };
  const face = (holder, url, name) => { // the picture, or the first letter of the name
    const img = holder.querySelector("img"), letter = holder.querySelector("span.face");
    if (img) { img.hidden = !url; if (url) img.src = url; }
    if (letter) { letter.hidden = !!url; letter.textContent = [...name.trim()][0]?.toUpperCase() || "?"; }
  };
  const draw = () => { $("profile-name").textContent = field.authorName.value; $("profile-no-picture").hidden = !field.authorImage.value; face(form.querySelector(".me-picture"), field.authorImage.value, field.authorName.value); };
  const changed = () => JSON.stringify(values()) !== saved;
  const openProfile = () => { $("who-menu").hidePopover(); if (document.querySelector("dialog[open]")) return; saved = JSON.stringify(values()); say(""); draw(); profile.showModal(); };
  const leave = () => {
    if (busy || (changed() && !confirm("Close without saving your changes?"))) return;
    for (const [k, v] of Object.entries(JSON.parse(saved))) field[k].value = v;
    profile.close();
  };
  $("profile-open").onclick = openProfile;
  $("profile-close").onclick = leave;
  profile.addEventListener("cancel", (e) => { e.preventDefault(); leave(); });
  profile.addEventListener("click", (e) => { if (e.target === profile) leave(); });
  form.addEventListener("input", () => { draw(); say(""); });
  $("profile-no-picture").onclick = () => { field.authorImage.value = ""; draw(); say(""); };
  $("profile-file").onchange = async () => {
    const [file] = $("profile-file").files;
    $("profile-file").value = "";
    if (!file) return;
    say("Uploading…");
    try {
      const f = await uploadFile(file);
      if (!f.image) throw new Error("That isn't an image a browser can show.");
      field.authorImage.value = f.url; draw(); say("Press Save to use this picture.");
    } catch (e) { say(e.message, true); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      const now = await request("/admin/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values()) });
      for (const [k, v] of Object.entries(now)) field[k].value = v;
      saved = JSON.stringify(values());
      draw(); face($("who"), now.authorImage, $("who").dataset.name); say("Saved.");
    } catch (error) { say(error.message, true); }
    busy = false;
  };
  if (new URLSearchParams(location.search).has("profile")) { history.replaceState(null, "", location.pathname); openProfile(); }
}

// Ctrl+K: jump to anything.
const finder = $("finder");
if (finder) {
  const places = [["New post", "/admin/posts/new"], ["New page", "/admin/pages/new"], ["Analytics: page views", "/admin"], ["Posts", "/admin/posts"], ["Pages", "/admin/pages"], ["Tags", "/admin/tags"], ["Media: images and files", "/admin/media"], ["Trash", "/admin/trash"],
    ["Settings: name, language, time zone", "/admin/settings/general"], ["Settings: meta data, search and sharing", "/admin/settings/general#sharing"], ["Settings: social accounts", "/admin/settings/general#socialLinks"], ["Settings: count page views", "/admin/settings/general#counting"],
    ["Settings: site design, logo, colour", "/admin/settings/design"], ["Settings: hero and home page", "/admin/settings/design#hero"], ["Settings: announcement and footer text", "/admin/settings/design#texts"], ["Settings: site design, main menu, navigation", "/admin/settings/site#menu"], ["Settings: site design, footer menu", "/admin/settings/site#footerMenu"], ["Settings: extra CSS", "/admin/settings/design#css"], ["Settings: email posting, posts by email", "/admin/settings/advanced#email"], ["Settings: added code", "/admin/settings/advanced#code"], ["Your profile: name, picture, about you", "/admin/profile"],
    ["Account, password, devices", "/admin/account"], ["Two-step sign-in (MFA)", "/admin/account#mfa"], ["Backup and restore", "/admin/settings/advanced#backup"]];
  let turn = 0, at = 0;
  const links = () => [...$("finder-list").querySelectorAll("a")];
  const mark = (n) => { const all = links(); if (!all.length) return; at = (n + all.length) % all.length; all.forEach((l, i) => l.classList.toggle("on", i === at)); all[at].scrollIntoView({ block: "nearest" }); };
  const look = async () => {
    const mine = ++turn, q = $("finder-text").value.trim();
    let found = [];
    try { found = await request(`/admin/api/find?q=${encodeURIComponent(q)}`); } catch { /* the places below still work */ }
    if (mine !== turn) return;
    const words = q.toLowerCase().split(/\s+/);
    const all = [...found, ...places.filter(([name]) => words.every((w) => name.toLowerCase().includes(w))).map(([title, url]) => ({ title, url, note: "" }))];
    $("finder-list").replaceChildren(...all.map((f) => {
      const li = document.createElement("li"), a = document.createElement("a"), note = document.createElement("span");
      a.href = f.url; a.textContent = f.title; note.className = "hint"; note.textContent = f.note;
      a.append(note); li.append(a);
      return li;
    }));
    if (!all.length) $("finder-list").textContent = "Nothing found.";
    mark(0);
  };
  const openFinder = () => { if (document.querySelector("dialog[open]")) return; $("finder-text").value = ""; finder.showModal(); look(); };
  for (const b of document.querySelectorAll("[data-find]")) b.addEventListener("click", openFinder);
  $("finder-text").addEventListener("input", look);
  $("finder-text").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); mark(at + (e.key === "ArrowDown" ? 1 : -1)); }
    if (e.key === "Enter") { e.preventDefault(); links()[at]?.click(); }
  });
  finder.addEventListener("click", (e) => { if (e.target === finder) finder.close(); });
  // In the editor's text, Ctrl+K makes a link instead.
  addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k" && document.activeElement?.id !== "body") { e.preventDefault(); openFinder(); } });
}

$("filter-button")?.addEventListener("click", () => {
  $("filters").hidden = !$("filters").hidden;
  $("filter-button").setAttribute("aria-expanded", !$("filters").hidden);
  if (!$("filters").hidden) $("filters").elements.q.focus();
});

// Lists: choose several and do one thing with them.
const bulk = $("bulk-bar");
if (bulk) {
  const boxes = [...document.querySelectorAll("#bulk [name=slug]")];
  const show = () => {
    const n = boxes.filter((b) => b.checked).length;
    bulk.classList.toggle("on", n > 0);
    $("bulk").classList.toggle("picking", n > 0);
    $("picked").textContent = n ? `${n} selected` : "Select all";
    $("pick-all").checked = n === boxes.length;
    $("pick-all").indeterminate = n > 0 && n < boxes.length;
    $("bulk-tag").hidden = $("bulk-action").value !== "tag";
  };
  $("pick-all").onchange = () => { for (const b of boxes) b.checked = $("pick-all").checked; show(); };
  $("bulk").addEventListener("change", (e) => { if (e.target.id !== "pick-all") show(); });
  $("bulk").addEventListener("submit", (e) => {
    if (e.submitter?.hasAttribute("formaction")) return; // the delete button of one row
    const n = boxes.filter((b) => b.checked).length, action = $("bulk-action").value;
    if (!n || !action) return e.preventDefault();
    const ask = { trash: `Move ${n} to the trash? You can restore them from there.`, draft: `Take ${n} off the blog and keep them as drafts?`, publish: `Publish ${n} now?` }[action];
    if (ask && !confirm(ask)) e.preventDefault();
  });
  show();
}

// Settings: menus as rows instead of plain text, and the colour picker.
for (const box of document.querySelectorAll("[data-menu]")) {
  const area = box.querySelector("textarea"), rows = document.createElement("div"), add = document.createElement("button");
  const write = () => { area.value = [...rows.children].map((r) => [...r.querySelectorAll("input")].map((i) => i.value.trim())).filter(([l, u]) => l || u).map(([l, u]) => `${l} | ${u}`).join("\n"); };
  const button = (icon, label, run) => { const b = document.createElement("button"); b.type = "button"; b.className = icon === "bin" ? "icon danger" : "icon"; b.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-${icon}"/></svg>`; b.setAttribute("aria-label", label); b.title = label; b.onclick = () => { run(); write(); area.dispatchEvent(new Event("input", { bubbles: true })); }; return b; };
  // Drag the grip with a mouse or a finger, or move with the arrow keys.
  const grip = (r) => {
    const g = button("grip", "Move: drag, or use the up and down arrow keys", () => {}), moved = () => { write(); area.dispatchEvent(new Event("input", { bubbles: true })); };
    g.classList.add("grip");
    g.onpointerdown = (e) => { g.setPointerCapture(e.pointerId); r.classList.add("moving"); };
    g.onpointermove = (e) => {
      if (!g.hasPointerCapture(e.pointerId)) return;
      const over = [...rows.children].find((o) => o !== r && e.clientY > o.getBoundingClientRect().top && e.clientY < o.getBoundingClientRect().bottom);
      if (!over) return;
      const { top, height } = over.getBoundingClientRect(), below = r.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (below ? e.clientY > top + height / 2 : e.clientY < top + height / 2) { below ? over.after(r) : over.before(r); g.setPointerCapture(e.pointerId); }
    };
    g.onpointerup = g.onpointercancel = () => { r.classList.remove("moving"); moved(); };
    g.onclick = null;
    g.onkeydown = (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      if (e.key === "ArrowUp") r.previousElementSibling?.before(r); else r.nextElementSibling?.after(r);
      g.focus(); moved();
    };
    return g;
  };
  const row = (label = "", url = "") => {
    const r = document.createElement("div"), name = document.createElement("input"), to = document.createElement("input");
    r.className = "menu-row";
    name.value = label; name.placeholder = "Label"; name.setAttribute("aria-label", "Label");
    to.value = url; to.placeholder = "/about/ or https://…"; to.setAttribute("aria-label", "Address");
    r.append(grip(r), name, to, button("bin", "Remove", () => r.remove()));
    rows.append(r);
    return name;
  };
  for (const line of area.value.split("\n").filter((l) => l.trim())) { const [l, ...u] = line.split("|"); row(l.trim(), u.join("|").trim()); }
  rows.oninput = write;
  add.type = "button"; add.textContent = "Add item"; add.onclick = () => row().focus();
  box.hidden = true;
  rows.className = "menu-rows";
  box.after(rows, add);
}
// Old bookmarks of cards that are on another page since version 0.5.0. The server doesn't get to see the part after #.
const movedTo = { "/admin/account#backup": "/admin/settings/advanced#backup", "/admin/settings/advanced#css": "/admin/settings/site#css", "/admin/settings/site#socialLinks": "/admin/settings/general#socialLinks", "/admin/settings/general#author": "/admin/profile" }[location.pathname + location.hash];
if (movedTo) location.replace(movedTo);
// Settings: the menu marks the part you are reading.
const spy = $("settings-nav");
if (spy) {
  const parts = [...spy.querySelectorAll("a")].filter((a) => a.pathname === location.pathname).map((a) => [a, $(a.hash.slice(1))]).filter(([, part]) => part);
  let chosen = null; // a part near the end of the page can't scroll to the top, so a click decides
  const markPart = () => {
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const read = parts.filter(([, part]) => part.getBoundingClientRect().top < 200).at(-1) || parts[0];
    const now = chosen || (atEnd && scrollY > 0 ? parts.at(-1) : read);
    for (const [a] of parts) a.toggleAttribute("aria-current", false);
    now?.[0].setAttribute("aria-current", "true");
  };
  const choose = () => { chosen = parts.find(([a]) => a.hash === location.hash) || null; markPart(); };
  addEventListener("hashchange", choose);
  for (const event of ["wheel", "touchmove", "keydown"]) addEventListener(event, () => { chosen = null; }, { passive: true });
  addEventListener("scroll", markPart, { passive: true });
  choose();
}
// Require two-step sign-in: the switch asks for the password before anything changes.
const require2 = document.querySelector("[data-require]");
if (require2) {
  const box = require2.elements.required, saved = require2.dataset.require === "yes", ask = require2.querySelector("[data-confirm-switch]"), cancel = require2.querySelector("[data-cancel]"), next = require2.querySelector("[data-next]");
  const show = () => { const other = box.checked !== saved; ask.hidden = !other; if (next) next.hidden = !box.checked; return other; };
  cancel.hidden = false;
  box.onchange = () => { if (show()) require2.elements.current.focus(); };
  cancel.onclick = () => { box.checked = saved; require2.elements.current.value = ""; show(); box.focus(); };
  box.checked = saved; // a browser may bring back a switch that was never saved
  show();
}
// Code boxes: the grey example can be put in the box to start from. It is saved only with the rest.
for (const box of document.querySelectorAll("[data-example]")) {
  const area = box.querySelector("textarea"), use = box.querySelector("button");
  const show = () => { use.hidden = !!area.value; };
  area.addEventListener("input", show);
  use.onclick = () => { area.value = area.placeholder; area.dispatchEvent(new Event("input", { bubbles: true })); area.focus(); area.setSelectionRange(0, 0); };
  show();
}
// Settings: find one by name, also with the "/" key.
const settingsSearch = $("settings-search");
if (settingsSearch) {
  const groups = [...document.querySelectorAll("#settings-nav [role=group]")];
  const found = () => [...document.querySelectorAll("#settings-nav a:not([hidden])")];
  settingsSearch.addEventListener("input", () => {
    const words = settingsSearch.value.trim().toLowerCase().split(/\s+/);
    for (const group of groups) {
      for (const a of group.querySelectorAll("a")) { const text = `${group.textContent.trim().split("\n")[0]} ${a.textContent} ${a.dataset.words}`.toLowerCase(); a.hidden = !words.every((w) => text.includes(w)); }
      group.hidden = !group.querySelector("a:not([hidden])");
    }
    $("settings-none").hidden = found().length > 0;
  });
  settingsSearch.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); if (settingsSearch.value.trim()) found()[0]?.click(); }
    if (e.key === "Escape") { settingsSearch.value = ""; settingsSearch.dispatchEvent(new Event("input")); settingsSearch.blur(); }
  });
  addEventListener("keydown", (e) => { if (e.key === "/" && !e.ctrlKey && !e.metaKey && !document.activeElement.matches("input, textarea, select")) { e.preventDefault(); settingsSearch.focus(); } });
}
// Meta data: how the home page looks in search results and when shared.
const metaPreview = $("meta-preview");
if (metaPreview) {
  const draw = () => {
    for (const el of metaPreview.querySelectorAll("strong")) el.textContent = $("seoTitle").value.trim() || metaPreview.dataset.title;
    for (const el of metaPreview.querySelectorAll("[data-text]")) el.textContent = $("seoDescription").value.trim() || metaPreview.dataset.text;
    const image = metaPreview.querySelector(".shared img"), from = $("shareImage").value.trim();
    image.onerror = () => { image.hidden = true; };
    image.hidden = !from; if (from) image.src = from;
  };
  document.querySelector("[data-watch]").addEventListener("input", draw); draw();
}
const timeThere = $("local-time");
if (timeThere) {
  const tell = () => { try { timeThere.textContent = `The local time there is ${new Intl.DateTimeFormat("en-GB", { timeZone: $("timeZone").value || "UTC", dateStyle: "medium", timeStyle: "short" }).format(new Date())}.`; } catch { timeThere.textContent = "Choose a time zone from the list."; } };
  $("timeZone").addEventListener("input", tell); setInterval(tell, 15_000); tell();
}
// Settings: say when something is changed but not saved.
for (const form of document.querySelectorAll("[data-watch]")) form.addEventListener("input", () => { form.querySelector("[data-unsaved]").hidden = false; });
for (const box of document.querySelectorAll("[data-colour]")) {
  const [typed, picker] = box.querySelectorAll("input"), mark = box.querySelector("svg"), standard = typed.placeholder;
  const show = (colour) => { if (mark) mark.style.fill = colour; };
  picker.oninput = () => { typed.value = picker.value; show(picker.value); };
  typed.oninput = () => { const colour = typed.value || standard; if (/^#[0-9a-f]{6}$/i.test(colour)) { picker.value = colour; show(colour); } };
}

// Design: the blog beside the options, with the choices that aren't saved yet.
const design = document.querySelector("form.design");
if (design) {
  const stage = $("design-frame"), marks = (name, chosen) => { for (const b of design.querySelectorAll(`[data-${name}]`)) b.setAttribute("aria-pressed", b === chosen); };
  let what = "home", turn = 0, wait, from = 0;
  const drawSite = async () => {
    const mine = ++turn;
    try {
      const { html } = await request("/admin/api/preview/design", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ what, settings: Object.fromEntries([...new FormData(design)].filter(([, v]) => typeof v === "string")) }) });
      if (mine !== turn) return;
      $("design-error").textContent = "";
      from = stage.contentWindow?.scrollY || 0;
      stage.srcdoc = withLook(html);
    } catch (e) { if (mine === turn) $("design-error").textContent = e.message; }
  };
  stage.addEventListener("load", () => {
    stage.contentWindow.scrollTo({ top: from, behavior: "instant" });
    stage.contentDocument.addEventListener("click", (e) => { if (e.target.closest?.("a, button")) e.preventDefault(); }); // a picture of the blog, not a way out
  });
  const soon = () => { clearTimeout(wait); wait = setTimeout(drawSite, 250); };
  design.addEventListener("input", soon); design.addEventListener("change", soon);
  // The sizes for browsers and phones are drawn here from the chosen picture, then the form goes its way.
  const drawIcons = async (url) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; img.src = url;
    await img.decode();
    const w = img.naturalWidth || 512, h = img.naturalHeight || w, sizes = {};
    for (const n of [32, 48, 180, 192, 512]) {
      const canvas = Object.assign(document.createElement("canvas"), { width: n, height: n }), pen = canvas.getContext("2d"), scale = Math.min(n / w, n / h);
      pen.imageSmoothingQuality = "high";
      if (n === 180) { pen.fillStyle = "#fff"; pen.fillRect(0, 0, n, n); } // an iPhone shows clear parts black
      pen.drawImage(img, (n - w * scale) / 2, (n - h * scale) / 2, w * scale, h * scale);
      sizes[n] = canvas.toDataURL("image/png").split(",")[1];
    }
    return sizes;
  };
  design.addEventListener("submit", async (e) => {
    const icon = design.elements.icon.value.trim();
    if (!icon || icon === design.dataset.made || /^\/(icon|favicon)[.-]/.test(icon)) return;
    e.preventDefault();
    design.dataset.made = icon;
    try { await request("/admin/api/app-icons", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ icon, sizes: await drawIcons(icon) }) }); } catch { /* a picture on another site that can't be read here: it is then used as it is */ }
    design.requestSubmit();
  });
  for (const b of design.querySelectorAll("[data-what]")) b.onclick = () => { what = b.dataset.what; marks("what", b); stage.contentWindow.scrollTo(0, 0); drawSite(); };
  for (const b of design.querySelectorAll("[data-size]")) b.onclick = () => { stage.style.width = b.dataset.size; marks("size", b); };
  const tabs = [...design.querySelectorAll("[role=tab]")];
  const openTab = (tab) => { for (const t of tabs) { const on = t === tab; t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1; const part = $(t.getAttribute("aria-controls")); part.hidden = !on; if (on) design.action = `/admin/settings/design#${part.querySelector("section").id}`; } }; // saving comes back to the same tab
  tabs.forEach((t, i) => { t.onclick = () => openTab(t); t.onkeydown = (e) => { const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (step) { const next = tabs[(i + step + tabs.length) % tabs.length]; openTab(next); next.focus(); } }; });
  const asked = () => { const part = location.hash && $(location.hash.slice(1))?.closest("[role=tabpanel]"); openTab(part ? $(part.getAttribute("aria-labelledby")) : tabs[0]); };
  addEventListener("hashchange", asked); asked();
  // A field on another tab that isn't right: show it, or the browser can't say what is wrong.
  design.addEventListener("invalid", (e) => { const part = e.target.closest("[role=tabpanel]"); if (part?.hidden) openTab($(part.getAttribute("aria-labelledby"))); }, true);
  drawSite();
}

// ---- Email posting --------------------------------------------------------
if ($("mail-form")) {
  const form = $("mail-form"), said = $("mail-said"), test = $("mail-test"), make = $("mail-make");
  test.hidden = false;
  if (make) make.hidden = false;
  test.onclick = async () => {
    said.classList.remove("bad-text"); said.textContent = "Connecting…"; test.disabled = true;
    try { said.textContent = (await request("/admin/api/email/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) })).message; }
    catch (e) { said.classList.add("bad-text"); said.textContent = e.message; }
    test.disabled = false;
  };
  // Without letters and numbers that look alike
  if (make) make.onclick = () => {
    const signs = "abcdefghjkmnpqrstuvwxyz23456789", bytes = crypto.getRandomValues(new Uint8Array(16));
    $("mail-secret").value = [...bytes].map((n) => signs[n % signs.length]).join("").replace(/(.{4})(?=.)/g, "$1-");
    $("mail-secret").focus(); $("mail-secret").select();
    make.textContent = "Make another";
    said.classList.remove("bad-text"); said.textContent = "Copy the secret word before you save. It isn't shown again.";
  };
}
