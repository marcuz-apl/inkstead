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

// Likes. The browser keeps a random mark for itself, and which posts it liked. Nothing is stored before the first like.
const like = document.querySelector("[data-like]");
if (like) {
  const button = like.querySelector("button"), number = like.querySelector("b"), word = number.nextElementSibling, note = like.querySelector("[role=status]"), key = "inkstead-likes";
  const load = () => { try { return { liked: [], ...JSON.parse(localStorage.getItem(key)) }; } catch { return { liked: [] }; } };
  const show = () => button.setAttribute("aria-pressed", load().liked.includes(like.dataset.like));
  button.hidden = false;
  button.addEventListener("click", async () => {
    const slug = like.dataset.like, mine = load(), on = !mine.liked.includes(slug);
    mine.mark ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    button.disabled = true;
    note.textContent = "";
    try {
      const answer = await fetch(`/api/like/${encodeURIComponent(slug)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mark: mine.mark, on }) }), result = await answer.json();
      if (!answer.ok) throw new Error(result.error);
      mine.liked = on ? [...mine.liked, slug] : mine.liked.filter((s) => s !== slug);
      try { localStorage.setItem(key, JSON.stringify(mine)); } catch { /* a private window */ }
      number.textContent = result.n;
      word.textContent = result.n === 1 ? "like" : "likes";
    } catch (e) { note.textContent = e instanceof TypeError || e instanceof SyntaxError ? "That didn't work. Try again later." : e.message; }
    button.disabled = false;
    show();
  });
  show();
}
