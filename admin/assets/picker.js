// The dialog that chooses or uploads an image, video or file, and the image boxes that use it.
let onPick, onLink, kind, library = []; // kind: "image", "video" or "" for anything
const fits = (f) => !kind || f[kind];
function showLibrary() {
  const q = $("picker-search").value.toLowerCase(), group = $("picker-group").value;
  const found = library.filter((f) => fits(f) && (!group || f.group === group) && f.name.toLowerCase().includes(q));
  $("picker-list").replaceChildren(...found.map((f) => {
    const li = document.createElement("li"), b = document.createElement("button"), name = document.createElement("p");
    b.type = "button"; b.className = "pick"; name.className = "name"; name.textContent = name.title = f.name;
    const face = document.createElement(f.image ? "img" : f.video ? "video" : "span");
    if (f.image) { face.src = f.url; face.alt = ""; face.loading = "lazy"; }
    else if (f.video) { face.src = `${f.url}#t=0.5`; face.preload = "metadata"; face.muted = true; }
    else { face.className = "file"; face.textContent = f.name.split(".").pop().toUpperCase(); }
    b.append(face, name);
    b.onclick = () => { $("picker").close(); onPick(f); };
    li.append(b);
    return li;
  }));
  if (!found.length) { const li = document.createElement("li"); li.className = "empty"; li.textContent = library.some(fits) ? "Nothing matches." : "Nothing here yet. Upload the first one."; $("picker-list").append(li); }
}
async function pick(then, title, what = "", link) {
  onPick = then; onLink = link; kind = what;
  $("picker-title").textContent = title; $("picker-error").textContent = ""; $("picker-search").value = $("picker-group").value = $("picker-url").value = ""; $("picker-file").accept = what ? `${what}/*` : "";
  $("picker-link").hidden = !link; $("picker-group").hidden = what === "video";
  $("picker-list").replaceChildren();
  $("picker").showModal();
  try { library = await request("/admin/api/media"); showLibrary(); } catch (e) { $("picker-error").textContent = e.message; }
}
$("picker-search").oninput = $("picker-group").onchange = showLibrary;
$("picker-link").onsubmit = (e) => { e.preventDefault(); e.stopPropagation(); if (onLink($("picker-url").value)) $("picker").close(); else $("picker-error").textContent = "That isn't the address of a YouTube or Vimeo video."; };
$("picker-file").onchange = async () => {
  const files = [...$("picker-file").files], list = $("picker-list");
  $("picker-file").value = "";
  $("picker-error").textContent = "";
  list.setAttribute("aria-busy", "true");
  try {
    const added = [];
    for (const f of files) added.push(await uploadFile(f));
    if (added.length === 1 && fits(added[0])) { $("picker").close(); onPick(added[0]); }
    else {
      library = await request("/admin/api/media"); showLibrary();
      if (kind && !added.some(fits)) $("picker-error").textContent = kind === "video" ? "That kind of video can't be played in a browser. Use .mp4 or .webm." : "That isn't an image a browser can show.";
    }
  } catch (e) { $("picker-error").textContent = e.message; }
  list.removeAttribute("aria-busy");
};

for (const box of document.querySelectorAll("[data-image-field]")) {
  const input = box.querySelector("input"), img = box.querySelector("img"), remove = box.querySelector("[data-remove]");
  const show = () => { img.hidden = remove.hidden = !input.value; if (input.value) img.src = input.value; else img.removeAttribute("src"); };
  input.oninput = show;
  box.querySelector("[data-choose]").onclick = () => pick((f) => { input.value = f.url; show(); input.dispatchEvent(new Event("input", { bubbles: true })); }, "Choose an image", "image");
  remove.onclick = () => { input.value = ""; show(); input.dispatchEvent(new Event("input", { bubbles: true })); };
}
