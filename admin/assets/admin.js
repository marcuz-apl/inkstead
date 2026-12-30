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

const zones = document.getElementById("zones");
if (zones && Intl.supportedValuesOf) for (const zone of ["UTC", ...Intl.supportedValuesOf("timeZone")]) zones.append(new Option("", zone));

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

// Small screens: the menu folds away.
$("menu-button")?.addEventListener("click", () => $("menu-button").setAttribute("aria-expanded", $("side-bar").classList.toggle("open")));

// Ctrl+K: jump to anything.
const finder = $("finder");
if (finder) {
  const places = [["New post", "/admin/posts/new"], ["New page", "/admin/pages/new"], ["Analytics: page views", "/admin"], ["Posts", "/admin/posts"], ["Pages", "/admin/pages"], ["Tags", "/admin/tags"], ["Media: images and files", "/admin/media"], ["Trash", "/admin/trash"],
    ["Settings: name, language, time zone, author", "/admin/settings/general"], ["Settings: design, logo, colour, announcement", "/admin/settings/design"], ["Settings: navigation, menu", "/admin/settings/navigation"], ["Settings: hero on the home page", "/admin/settings/design#hero"], ["Settings: footer and social links", "/admin/settings/navigation#footerMenu"], ["Settings: count page views", "/admin/settings/general#counting"], ["Settings: meta data, search and sharing", "/admin/settings/sharing"], ["Settings: code", "/admin/settings/code"],
    ["Account, password, devices", "/admin/account"], ["Two-step sign-in (MFA)", "/admin/account#mfa"], ["Download a backup", "/admin/account"]];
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
  document.querySelector("[data-find]")?.addEventListener("click", openFinder);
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
  const row = (label = "", url = "") => {
    const r = document.createElement("div"), name = document.createElement("input"), to = document.createElement("input");
    r.className = "menu-row";
    name.value = label; name.placeholder = "Label"; name.setAttribute("aria-label", "Label");
    to.value = url; to.placeholder = "/about/ or https://…"; to.setAttribute("aria-label", "Address");
    r.append(name, to, button("up", "Move up", () => r.previousElementSibling?.before(r)), button("down", "Move down", () => r.nextElementSibling?.after(r)), button("bin", "Remove", () => r.remove()));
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
// Settings: the menu marks the part you are reading.
const spy = $("settings-nav");
if (spy) {
  const parts = [...spy.querySelectorAll("a")].filter((a) => a.pathname === location.pathname).map((a) => [a, $(a.hash.slice(1))]).filter(([, part]) => part);
  let chosen = null; // a part near the end of the page can't scroll to the top, so a click decides
  const markPart = () => {
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const read = parts.filter(([, part]) => part.getBoundingClientRect().top < 160).at(-1) || parts[0];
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
// Settings: find one by name, also with the "/" key.
const settingsSearch = $("settings-search");
if (settingsSearch) {
  const groups = [...document.querySelectorAll("#settings-nav [role=group]")];
  const found = () => [...document.querySelectorAll("#settings-nav a:not([hidden])")];
  settingsSearch.addEventListener("input", () => {
    const words = settingsSearch.value.trim().toLowerCase().split(/\s+/);
    for (const group of groups) {
      for (const a of group.querySelectorAll("a")) { const text = `${a.textContent} ${a.dataset.words}`.toLowerCase(); a.hidden = !words.every((w) => text.includes(w)); }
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
