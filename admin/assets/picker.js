// The dialog that chooses or uploads an image, and the image boxes that use it.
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

for (const box of document.querySelectorAll("[data-image-field]")) {
  const input = box.querySelector("input"), img = box.querySelector("img"), remove = box.querySelector("[data-remove]");
  const show = () => { img.hidden = remove.hidden = !input.value; if (input.value) img.src = input.value; else img.removeAttribute("src"); };
  input.oninput = show;
  box.querySelector("[data-choose]").onclick = () => pick((f) => { input.value = f.url; show(); input.dispatchEvent(new Event("input", { bubbles: true })); }, "Choose an image", true);
  remove.onclick = () => { input.value = ""; show(); input.dispatchEvent(new Event("input", { bubbles: true })); };
}
