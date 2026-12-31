import { slugify } from "./content.js";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";

export const defaults = {
  title: "Inkstead",
  description: "Thoughts, stories, ideas, hypotheses on STEM.",
  url: "https://inkstead.alfazen.org",
  language: "en",
  timeZone: "UTC",
  authorName: "", // empty: the name chosen at setup
  authorSlug: "",
  authorBio: "",
  authorImage: "",
  icon: "",
  logo: "",
  accent: "",
  iconColor: "", // empty: the standard blue
  madeIcons: "", // the picture that the app icons in images/app-icon were made from
  home: "list",
  heroImage: "", // the wide picture at the top of the home page; empty: none
  heroText: "", // empty: the tagline
  announcement: "",
  seoTitle: "",
  seoDescription: "",
  shareImage: "",
  headerName: "Inkstead", // empty: the blog's name
  menu: "Home | /\nAbout | /about/",
  footer: "", // empty: the tagline; {year} becomes the current year
  footerMenu: "RSS | /follow/",
  socialLinks: "",
  customCss: "",
  codeHead: "",
  codeFoot: "",
  countViews: "yes", // "no": page views are not counted
  comments: "yes", // "no": guests can't comment, and no comments are shown
  likes: "yes", // the same for likes
  requireMfa: "", // "yes": nobody gets in without two-step sign-in
  mediaGroups: "{}", // files moved by hand on the Media page: address -> "system" or "own" (the group of its kind), as JSON
  tagInfo: "{}", // names, descriptions and images of tags, as JSON; a tag listed here stays when no post has it
};

let cached;
export const settingsVersion = { n: 0 };

// After the first sign-in is made, whose name is also the author's.
export function refreshSettings() { cached = undefined; settingsVersion.n++; }

export function getSettings() {
  if (!cached) {
    cached = { ...defaults };
    for (const { key, value } of all("SELECT key, value FROM settings")) if (key in defaults) cached[key] = value;
    const user = get("SELECT username FROM users ORDER BY id LIMIT 1")?.username || "";
    cached.authorName ||= user.charAt(0).toUpperCase() + user.slice(1) || cached.title;
    cached.authorSlug ||= slugify(cached.authorName) || "author";
  }
  return cached;
}

export const menuItems = (text) => text.split("\n").map((line) => {
  const [label, ...rest] = line.split("|");
  return { label: label.trim(), url: rest.join("|").trim() };
}).filter((m) => m.label && m.url);

export function checkSettings(input) {
  const s = {};
  for (const key of Object.keys(defaults)) if (typeof input[key] === "string") s[key] = input[key].replace(/\r\n/g, "\n").trim();
  if ("title" in s && !s.title) throw new UserError("The site needs a name.");
  if ("url" in s) {
    let url;
    try { url = new URL(s.url); } catch { throw new UserError("The web address must be complete, such as https://notes.example.org"); }
    if (!/^https?:$/.test(url.protocol)) throw new UserError("The web address must start with https:// or http://");
    s.url = url.origin; // the blog always lives at the top of its address
  }
  if ("timeZone" in s) {
    try { new Intl.DateTimeFormat("en", { timeZone: s.timeZone }); } catch { throw new UserError(`"${s.timeZone}" is not a known time zone. Try one like Europe/London.`); }
  }
  if ("language" in s && !/^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(s.language)) throw new UserError("The language must be a code such as en or zh-CN.");
  if (s.authorSlug && !/^[\p{L}\p{N}_-]+$/u.test(s.authorSlug)) throw new UserError("The author address can only hold letters, numbers and hyphens.");
  for (const key of ["menu", "footerMenu", "socialLinks"]) if (key in s) for (const line of s[key].split("\n").filter((l) => l.trim())) {
    const [item] = menuItems(line);
    if (!item || !/^(\/|#|https?:|mailto:)/i.test(item.url)) throw new UserError(`Menu line "${line}" should look like: About | /about/`);
  }
  if (s.iconColor && !/^#[0-9a-f]{6}$/i.test(s.iconColor)) throw new UserError("The icon colour must look like #1d5bb0.");
  if (s.accent && !/^#[0-9a-f]{6}$/i.test(s.accent)) throw new UserError("The accent colour must look like #1f4e8c.");
  if ("home" in s && !["list", "cards"].includes(s.home)) throw new UserError("Choose how the home page looks.");
  for (const key of ["icon", "logo", "authorImage", "shareImage", "heroImage"]) if (s[key] && !/^(\/(?!\/)|https:\/\/)/i.test(s[key])) throw new UserError("An image address must start with / or https://");
  for (const key of ["tagInfo", "mediaGroups"]) if (key in s) {
    let value;
    try { value = JSON.parse(s[key]); } catch { /* reported below */ }
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((v) => v === null)) throw new UserError("The settings hold something that can't be read.");
  }
  return s;
}

// Does something as if these settings were saved, for a preview. "work" must not wait for anything, so no visitor gets these.
export function withSettings(input, work) {
  const saved = getSettings();
  cached = { ...saved, ...checkSettings(input) };
  try { return work(); } finally { cached = saved; }
}

export function saveSettings(input) {
  const s = checkSettings(input);
  transaction(() => {
    for (const [key, value] of Object.entries(s)) run("INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);
  });
  cached = undefined;
  settingsVersion.n++;
}

// ---- Tags -----------------------------------------------------------------
export const keptTags = () => Object.entries(JSON.parse(getSettings().tagInfo)).filter(([, t]) => t.name).map(([slug, t]) => ({ slug, name: t.name }));
export const tagInfo = (slug) => { const all = JSON.parse(getSettings().tagInfo); return Object.hasOwn(all, slug) ? all[slug] : { description: "", image: "" }; };
export function saveTagInfo(oldSlug, slug, info) {
  const all = JSON.parse(getSettings().tagInfo);
  delete all[oldSlug];
  if (slug) all[slug] = { name: info.name, description: info.description, image: info.image };
  saveSettings({ tagInfo: JSON.stringify(all) });
}
