// The groups of the Media page. Files stay where they are, so an address in a post never breaks.
import { extname } from "node:path";
import { media, slugify } from "./content.js";
import { UserError } from "./errors.js";
import { appIcons } from "./icon.js";
import { getSettings, saveSettings } from "./settings.js";

export const groups = { system: "System", posts: "Posts", video: "Video", documents: "Documents", other: "Other" };
export const groupHints = { system: "App icons, logos and other pictures of the blog itself. The app icons are made for you and follow the icon and colour in Design.", posts: "Pictures for posts and pages.", video: "Videos to play in a post.", documents: "Word, Excel, PowerPoint, PDF, Markdown and text. Readers download these.", other: "Anything else, such as scripts and .zip files. Readers download these." };

// Where the blog itself shows a picture. A file used here must not look unused.
function usedByBlog() {
  const s = getSettings(), uses = new Map();
  const add = (url, what) => { if (url) uses.set(url, [...(uses.get(url) || []), what]); };
  add(s.logo, "Logo"); add(s.icon, "Icon"); add(s.heroImage, "Hero"); add(s.authorImage, "Your picture"); add(s.shareImage, "Image for sharing");
  for (const t of Object.values(JSON.parse(s.tagInfo))) add(t?.image, `Tag ${t.name || ""}`.trim());
  return uses;
}
const papers = /\.(docx?|dotx?|docm|rtf|odt|pages|xlsx?|xlsm|xltx|ods|numbers|csv|tsv|pptx?|ppsx?|potx|odp|key|pdf|epub|md|markdown|txt)$/i;
const natural = (f) => (f.video ? "video" : f.image ? "posts" : papers.test(f.name) ? "documents" : "other");
const words = /(^|[^a-z])(logo|icon|favicon|avatar|brand|branding)([^a-z]|$)/i;

export function groupedMedia() {
  const s = getSettings(), moved = JSON.parse(s.mediaGroups), blog = usedByBlog(), names = [s.title, s.headerName].map(slugify).filter(Boolean);
  // The app icons come first. They are made by the blog, so they can be used and downloaded, but not moved or deleted.
  const made = appIcons().map((f) => ({ ...f, group: "system", usedBy: [...f.usedBy, ...(blog.get(f.url) || [])] }));
  return [...made, ...media().map((f) => {
    const own = blog.get(f.url) || blog.get(decodeURIComponent(f.url)) || [];
    const guess = f.image && (own.length || words.test(f.name) || names.includes(slugify(f.name.slice(0, -extname(f.name).length)))) ? "system" : natural(f);
    const group = moved[f.url] === "system" ? "system" : moved[f.url] === "own" ? natural(f) : guess;
    return { ...f, group, other: group === "system" ? natural(f) : "system", usedBy: [...own, ...f.usedBy] };
  })];
}
export function moveMedia(url, to) {
  const all = groupedMedia(), f = all.find((x) => x.url === url);
  if (!f) throw new UserError("That file no longer exists.", 404);
  if (f.app) throw new UserError("The app icons stay in this group.");
  if (to !== f.other) throw new UserError("That file can't be in this group.");
  const known = JSON.parse(getSettings().mediaGroups);
  saveSettings({ mediaGroups: JSON.stringify({ ...known, [url]: to === "system" ? "system" : "own" }) });
}
