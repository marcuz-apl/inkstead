// The search window. Without this script the magnifier simply opens the search page.
const opener = document.querySelector("[data-search]"), box = document.getElementById("search-box");
if (opener && box?.showModal) {
  const input = box.querySelector("input"), list = box.querySelector("ul"), note = box.querySelector("p");
  let turn = 0, timer;
  const line = (r) => {
    const li = document.createElement("li"), a = document.createElement("a"), title = document.createElement("strong");
    a.href = r.url;
    title.textContent = r.title;
    a.append(title);
    if (r.about) { const about = document.createElement("span"); about.textContent = r.about; a.append(about); }
    li.append(a);
    return li;
  };
  const look = async () => {
    const q = input.value.trim(), mine = ++turn;
    if (!q) { list.replaceChildren(); note.textContent = ""; return; }
    try {
      const found = await (await fetch(`/search.json?q=${encodeURIComponent(q)}`)).json();
      if (mine !== turn) return;
      list.replaceChildren(...found.map(line));
      note.textContent = found.length ? "" : `Nothing found for “${q}”.`;
    } catch { if (mine === turn) note.textContent = "The search can't be reached at the moment."; }
  };
  const open = () => { if (box.open) return; box.showModal(); input.select(); };
  opener.addEventListener("click", (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(); });
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(look, 120); });
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  box.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const stops = [input, ...list.querySelectorAll("a")], at = stops.indexOf(document.activeElement);
    e.preventDefault();
    stops[Math.min(stops.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))].focus();
  });
  addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); open(); } });
}

// "Copy" beside an address
for (const b of document.querySelectorAll("[data-copy-from]")) {
  const from = document.getElementById(b.dataset.copyFrom);
  b.hidden = false;
  b.addEventListener("click", async () => {
    from.select();
    try { await navigator.clipboard.writeText(from.value); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 2000); }
    catch { /* the address is selected, so Ctrl+C works */ }
  });
}

// Phones: the menu also closes with Escape or a tap beside it.
const burger = document.querySelector(".burger");
if (burger) {
  addEventListener("click", (e) => { if (!burger.contains(e.target)) burger.open = false; });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && burger.open) { burger.open = false; burger.querySelector("summary").focus(); } });
}
