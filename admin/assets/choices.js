// Language and time zone: a list to search by name, instead of a code to know by heart.
// Without this script the two are plain fields that take the code.
{
  const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

  // field: the input that is sent. make(): the list, as { value, name, note, words }. other(typed): a value that isn't in the list, or null.
  const searchable = (field, { make, name, other, placeholder }) => {
    const box = document.createElement("div"), input = document.createElement("input"), list = document.createElement("ul"), label = document.querySelector(`label[for="${field.id}"]`);
    let all, shown = [], at = -1;
    box.className = "choose";
    Object.assign(input, { type: "text", id: `${field.id}-search`, autocomplete: "off", spellcheck: false, placeholder });
    for (const [k, v] of Object.entries({ role: "combobox", "aria-expanded": "false", "aria-autocomplete": "list", "aria-controls": `${field.id}-list` })) input.setAttribute(k, v);
    if (field.hasAttribute("aria-describedby")) input.setAttribute("aria-describedby", field.getAttribute("aria-describedby"));
    list.id = `${field.id}-list`; list.hidden = true; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", label.textContent);
    label.htmlFor = input.id;
    field.type = "hidden";
    field.after(box);
    box.append(input, list);

    const showChosen = () => { input.value = name(field.value); };
    const close = () => { list.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
    const mark = (n) => {
      if (!shown.length) return;
      at = (n + shown.length) % shown.length;
      [...list.children].forEach((li, i) => li.setAttribute("aria-selected", i === at));
      input.setAttribute("aria-activedescendant", list.children[at].id);
      list.children[at].scrollIntoView({ block: "nearest" });
    };
    const take = (value) => {
      const changed = value !== field.value;
      field.value = value;
      showChosen(); close();
      if (changed) field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const open = (typed = "") => {
      all ||= make().map((c) => ({ ...c, find: plain(`${c.name} ${c.value} ${c.note} ${c.words || ""}`), first: plain(c.title || c.name) }));
      for (const c of all) c.tokens ||= new Set(c.find.split(/[^\p{L}\p{N}]+/u));
      const q = plain(typed.trim()), words = q.split(/[\s,()]+/).filter(Boolean);
      shown = words.length ? all.filter((c) => words.every((w) => c.find.includes(w))) : all;
      // The exact name first, then the usual time of a region, whole words and names that begin so, and beginnings of other words.
      const rank = (c) => (c.value.toLowerCase() === q || c.first === q ? 0 : c.usual === `${q} time` ? 1 : c.first.startsWith(q) || words.every((w) => c.tokens.has(w)) ? 2 : words.every((w) => [...c.tokens].some((t) => t.startsWith(w))) ? 3 : 4);
      if (words.length) shown = shown.map((c) => [rank(c), c]).sort((a, b) => a[0] - b[0] || !!b[1].big - !!a[1].big).map(([, c]) => c); // well-known places first, then the order of the list
      const extra = !shown.length && other(typed.trim());
      if (extra) shown = [{ value: extra, name: name(extra), note: "Use this code" }];
      list.replaceChildren(...shown.map((c, i) => {
        const li = document.createElement("li"), main = document.createElement("span"), note = document.createElement("span");
        li.id = `${list.id}-${i}`; li.setAttribute("role", "option"); li.dataset.value = c.value;
        li.classList.toggle("now", c.value === field.value);
        main.textContent = c.name; note.textContent = c.note; note.className = "hint";
        li.append(main, note);
        return li;
      }));
      if (!shown.length) { const li = document.createElement("li"); li.className = "none"; li.textContent = "Nothing found. Try another spelling."; list.append(li); }
      list.hidden = false;
      list.scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-expanded", "true");
      at = -1;
      const now = words.length ? 0 : shown.findIndex((c) => c.value === field.value);
      if (now >= 0) mark(now); else input.removeAttribute("aria-activedescendant");
    };

    input.addEventListener("focus", () => input.select());
    input.addEventListener("click", () => { if (list.hidden) open(); });
    input.addEventListener("input", (e) => { e.stopPropagation(); open(input.value); }); // looking around is not a change yet
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (list.hidden) open(); else mark(at + (e.key === "ArrowDown" ? 1 : -1)); }
      else if (e.key === "Enter" && !list.hidden) { e.preventDefault(); if (shown[at]) take(shown[at].value); }
      else if (e.key === "Escape" && !list.hidden) { e.preventDefault(); showChosen(); close(); }
    });
    input.addEventListener("blur", () => { showChosen(); close(); });
    list.addEventListener("mousedown", (e) => e.preventDefault()); // the field keeps the focus
    list.addEventListener("click", (e) => { const li = e.target.closest("[data-value]"); if (li) take(li.dataset.value); });
    showChosen();
    return take;
  };

  // ---- Language
  const codes = "af sq am ar hy as az eu be bn bs bg my ca zh-CN zh-HK zh-TW co hr cs da nl nl-BE en en-AU en-CA en-IN en-IE en-NZ en-ZA en-GB en-US eo et fil fi fr fr-BE fr-CA fr-CH fy gl ka de de-AT de-CH el gu ht ha he hi hu is ig id ga it it-CH ja jv kn kk km rw ko ku ky lo la lv lt lb mk mg ms ml mt mi mr mn ne nb nn no or ps fa pl pt pt-BR pt-PT pa qu ro ru sm gd sr st sn sd si sk sl so es es-AR es-CL es-CO es-MX es-ES es-US su sw sv tg ta tt te th bo ti tr tk uk ur ug uz vi cy wo xh yi yo zu".split(" ");
  const inEnglish = new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" });
  const title = (code) => { try { return inEnglish.of(code).replace(/ \((.+)\)$/, ", $1"); } catch { return code; } };
  const languageName = (code) => (title(code) === code ? code : `${title(code)} (${code})`);
  const language = document.getElementById("language");
  if (language) searchable(language, {
    placeholder: "Search by name, such as French", name: languageName,
    make: () => codes.map((value) => {
      let own = "";
      try { own = new Intl.DisplayNames([value], { type: "language", languageDisplay: "standard" }).of(value); } catch { /* the browser doesn't know its own name for it */ }
      return { value, name: languageName(value), title: title(value), note: own && own !== value && !value.startsWith("en") ? own : "", words: value.startsWith("zh") ? "mandarin cantonese" : value === "fa" ? "farsi" : value === "fil" ? "tagalog" : "" };
    }).sort((a, b) => a.title.localeCompare(b.title)),
    other: (typed) => { if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(typed)) return null; try { const [code] = Intl.getCanonicalLocales(typed); return inEnglish.of(code) !== code ? code : null; } catch { return null; } },
  });

  // ---- Time zone
  // Browsers still list some places under an old name.
  const today = { "Asia/Calcutta": "Asia/Kolkata", "Asia/Saigon": "Asia/Ho_Chi_Minh", "Asia/Katmandu": "Asia/Kathmandu", "Asia/Rangoon": "Asia/Yangon", "Europe/Kiev": "Europe/Kyiv", "Atlantic/Faeroe": "Atlantic/Faroe", "America/Godthab": "America/Nuuk", "Pacific/Truk": "Pacific/Chuuk", "Pacific/Ponape": "Pacific/Pohnpei" };
  const modern = (id) => { const now = today[id]; try { if (now) new Intl.DateTimeFormat("en", { timeZone: now }); return now || id; } catch { return id; } };
  const zone = document.getElementById("timeZone"), here = modern(Intl.DateTimeFormat().resolvedOptions().timeZone);
  // Places people look for that have no zone of their own name.
  const near = { "Asia/Shanghai": "Beijing Shenzhen Guangzhou China", "Asia/Kolkata": "Calcutta Mumbai Delhi Bangalore Chennai India IST", "America/Los_Angeles": "San Francisco Seattle Portland San Diego Las Vegas California", "America/New_York": "Washington Boston Miami Atlanta Philadelphia Orlando", "America/Chicago": "Houston Dallas Austin Minneapolis New Orleans Texas", "America/Denver": "Salt Lake City Albuquerque Colorado", "America/Phoenix": "Arizona", "America/Toronto": "Ottawa Montreal Quebec Hamilton Ontario", "America/Edmonton": "Calgary Alberta", "America/Vancouver": "Victoria British Columbia", "America/Regina": "Saskatoon Saskatchewan", "America/Winnipeg": "Manitoba", "America/Halifax": "Nova Scotia New Brunswick Prince Edward Island", "America/St_Johns": "Newfoundland", "America/Sao_Paulo": "Rio de Janeiro Brasilia Brazil", "Europe/London": "England Scotland Wales Manchester Edinburgh UK United Kingdom GMT BST", "Europe/Berlin": "Munich Hamburg Frankfurt Cologne Germany CET CEST", "Europe/Paris": "Lyon Marseille France CET CEST", "Europe/Madrid": "Barcelona Spain", "Europe/Rome": "Milan Naples Italy", "Europe/Amsterdam": "Rotterdam Netherlands", "Europe/Zurich": "Geneva Bern Basel Switzerland", "Europe/Moscow": "Saint Petersburg Russia", "Europe/Istanbul": "Ankara Turkey", "Asia/Tokyo": "Osaka Kyoto Japan JST", "Asia/Seoul": "Busan Korea KST", "Asia/Ho_Chi_Minh": "Saigon Hanoi Vietnam", "Asia/Jakarta": "Indonesia", "Asia/Manila": "Philippines", "Asia/Karachi": "Lahore Islamabad Pakistan", "Asia/Dubai": "Abu Dhabi Emirates", "Asia/Riyadh": "Jeddah Saudi Arabia", "Asia/Jerusalem": "Tel Aviv Israel", "Africa/Johannesburg": "Cape Town Durban South Africa", "Africa/Lagos": "Abuja Nigeria", "Australia/Sydney": "Canberra AEST AEDT", "Pacific/Auckland": "Wellington Christchurch New Zealand NZST NZDT", "Pacific/Honolulu": "Hawaii" };
  const part = (id, style, type = "timeZoneName") => new Intl.DateTimeFormat("en-US", { timeZone: id, timeZoneName: style }).formatToParts(new Date()).find((p) => p.type === type).value;
  const offset = (id) => part(id, "longOffset").replace("GMT", "UTC").replace(/^UTC$/, "UTC+00:00");
  const zoneName = (id) => { if (id === "UTC") return "UTC"; const [region, ...rest] = id.split("/"); return rest.length ? `${rest.at(-1).replaceAll("_", " ")}, ${[region, ...rest.slice(0, -1)].join(", ").replaceAll("_", " ")}` : id; };
  if (zone) {
    const take = searchable(zone, {
      placeholder: "Search by city or region, such as Toronto", name: (id) => { try { return id === "UTC" ? "UTC" : `${zoneName(id)}, ${offset(id)}`; } catch { return id; } },
      make: () => ["UTC", ...(Intl.supportedValuesOf?.("timeZone") || []).filter((z) => z !== "UTC").map(modern)].map((value) => {
        const time = new Intl.DateTimeFormat("en-GB", { timeZone: value, hour: "2-digit", minute: "2-digit" }).format(new Date());
        return { value, name: zoneName(value), title: zoneName(value).split(",")[0], big: value in near, usual: plain(part(value, "longGeneric")), note: value === "UTC" ? `now ${time}` : `${offset(value)}, now ${time}`, words: `${part(value, "long")} ${part(value, "short")} ${part(value, "shortGeneric")} ${part(value, "longGeneric")} ${near[value] || ""} ${value === "UTC" ? "GMT universal" : ""}` };
      }).sort((a, b) => (b.value === "UTC") - (a.value === "UTC") || a.name.localeCompare(b.name)),
      other: (typed) => { try { return modern(new Intl.DateTimeFormat("en", { timeZone: typed }).resolvedOptions().timeZone); } catch { return null; } },
    });
    const mine = document.getElementById("zone-here");
    if (mine && here) {
      const same = () => { mine.hidden = zone.value === here; };
      mine.textContent = `Use the time zone of this computer: ${zoneName(here)}`;
      mine.onclick = () => { take(here); mine.hidden = true; document.getElementById("timeZone-search").focus(); };
      zone.addEventListener("input", same); same();
    }
  }
}
