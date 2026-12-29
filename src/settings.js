import { all, run, transaction } from "./db.js";
import { UserError } from "./errors.js";

export const defaults = {
  title: "alfazen notes",
  description: "Thoughts, stories, ideas, hypotheses on STEM.",
  url: "https://notes.alfazen.org",
  language: "en",
  timeZone: "UTC",
  authorName: "alfazen canusine",
  authorSlug: "zen",
  menu: "Home | /\nAbout | /about/\nSearch | /search/\nRSS | /feed.xml",
  footer: "",
  customCss: "",
};

let cached;
export const settingsVersion = { n: 0 };

export function getSettings() {
  if (!cached) {
    cached = { ...defaults };
    for (const { key, value } of all("SELECT key, value FROM settings")) if (key in defaults) cached[key] = value;
  }
  return cached;
}

export const menuItems = (text) => text.split("\n").map((line) => {
  const [label, ...rest] = line.split("|");
  return { label: label.trim(), url: rest.join("|").trim() };
}).filter((m) => m.label && m.url);

export function saveSettings(input) {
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
  if ("authorSlug" in s && !/^[\p{L}\p{N}_-]+$/u.test(s.authorSlug)) throw new UserError("The author address can only hold letters, numbers and hyphens.");
  if ("menu" in s) for (const line of s.menu.split("\n").filter((l) => l.trim())) {
    const [item] = menuItems(line);
    if (!item || !/^(\/|#|https?:|mailto:)/i.test(item.url)) throw new UserError(`Menu line "${line}" should look like: About | /about/`);
  }
  transaction(() => {
    for (const [key, value] of Object.entries(s)) run("INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);
  });
  cached = undefined;
  settingsVersion.n++;
}
