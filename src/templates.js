import nunjucks from "nunjucks";
import { config } from "./config.js";
import { slugify } from "./content.js";
import { renderInline } from "./markdown.js";
import { getSettings, menuItems } from "./settings.js";

function setUp(folder) {
  // noCache: a changed template shows at the next page load, without a restart
  const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(folder, { noCache: true }), { autoescape: true, throwOnUndefined: false });
  const show = (options) => (ms) => new Intl.DateTimeFormat("en-GB", { timeZone: getSettings().timeZone, ...options }).format(ms);
  env.addFilter("isoDate", (ms) => new Date(ms).toISOString());
  env.addFilter("rssDate", (ms) => new Date(ms).toUTCString());
  env.addFilter("dayMonth", show({ day: "2-digit", month: "short" }));
  env.addFilter("longDate", show({ day: "numeric", month: "long", year: "numeric" }));
  env.addFilter("date", show({ day: "numeric", month: "short", year: "numeric" }));
  env.addFilter("year", show({ year: "numeric" }));
  env.addFilter("dateTime", show({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  env.addFilter("shortDay", (day) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(day)));
  env.addFilter("inline", (text) => new nunjucks.runtime.SafeString(renderInline(text)));
  env.addFilter("tagSlug", (tag) => encodeURIComponent(slugify(tag)));
  env.addFilter("fileSize", (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`));
  env.addFilter("json", (value) => new nunjucks.runtime.SafeString(JSON.stringify(value).replace(/</g, "\\u003c"))); // for a script block
  env.addFilter("featured", (posts) => posts.filter((p) => p.featured));
  env.addFilter("byYear", (posts) => {
    const year = show({ year: "numeric" }), years = new Map();
    for (const p of posts) years.set(year(p.date), [...(years.get(year(p.date)) || []), p]);
    return [...years];
  });
  // Feed readers need full addresses for images and links.
  env.addFilter("fullUrls", (html, base) => html.replace(/(href|src)="\/(?!\/)/g, `$1="${base}/`));
  return (name, data) => { const site = getSettings(); return env.render(name, { now: Date.now(), site: { ...site, menu: menuItems(site.menu), footerMenu: menuItems(site.footerMenu), socialLinks: menuItems(site.socialLinks) }, ...data }); };
}

export const theme = setUp(config.themeDir);
export const adminPage = setUp(config.adminDir);
