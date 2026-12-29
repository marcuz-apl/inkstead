// Small helpers used on every admin page.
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
    const label = copy.textContent;
    try { await navigator.clipboard.writeText(copy.dataset.copy); copy.textContent = "Copied"; setTimeout(() => (copy.textContent = label), 1500); }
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
