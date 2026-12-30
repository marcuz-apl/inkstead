// Light or dark, for the blog and the admin panel. Without a choice, both follow the device.
// Runs before the page is drawn, so a page never flashes in the wrong colours.
(() => {
  const root = document.documentElement, device = matchMedia("(prefers-color-scheme: dark)");
  const chosen = () => { try { const look = localStorage.getItem("look"); return look === "light" || look === "dark" ? look : ""; } catch { return ""; } };
  const isDark = () => (root.dataset.look || (device.matches ? "dark" : "light")) === "dark";
  const use = (look) => { if (look) root.dataset.look = look; else delete root.dataset.look; };
  const name = () => { for (const b of document.querySelectorAll("[data-look-button]")) b.title = b.ariaLabel = isDark() ? "Use light colours" : "Use dark colours"; };
  use(chosen());
  root.dataset.js = "";
  document.addEventListener("DOMContentLoaded", name);
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.("[data-look-button]")) return;
    const look = isDark() ? "light" : "dark", same = look === (device.matches ? "dark" : "light"); // back to what the device has: follow it again
    try { if (same) localStorage.removeItem("look"); else localStorage.setItem("look", look); } catch { /* storage is off: it lasts until the next page */ }
    use(same ? "" : look);
    name();
  });
  addEventListener("storage", (e) => { if (e.key === "look" || e.key === null) { use(chosen()); name(); } }); // changed in another tab
  device.addEventListener("change", name);
})();
