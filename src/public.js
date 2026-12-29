// The pages everyone can see.
import { statSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { contentVersion, entries, liveEntry, livePosts, mediaPath, redirectFor, search, slugify, tagsOf } from "./content.js";
import { publicHeaders, redirect, send, sendFile } from "./http.js";
import { escapeHtml, sections } from "./markdown.js";
import { getSettings, settingsVersion } from "./settings.js";
import { theme } from "./templates.js";

const html = "text/html; charset=utf-8", xml = "application/xml; charset=utf-8";
const fresh = { ...publicHeaders, "cache-control": "no-cache" }; // may be stored, but is checked for changes each time

// Finished pages are kept for up to 30 seconds, so a busy moment doesn't build the same page over and over.
const kept = new Map();
let keptFor = "";
function keep(key, build) {
  const now = [contentVersion.n, settingsVersion.n, ...["style.css", "base.njk", "post.njk", "list.njk", "page.njk"].map((f) => { try { return statSync(join(config.themeDir, f)).mtimeMs; } catch { return 0; } })].join();
  if (now !== keptFor || kept.size > 500) { kept.clear(); keptFor = now; }
  const found = kept.get(key);
  if (found && found.until > Date.now()) return found.text;
  const text = build();
  kept.set(key, { text, until: Date.now() + 30_000 });
  return text;
}

const assets = () => { let v = settingsVersion.n; try { v += "-" + Math.trunc(statSync(join(config.themeDir, "style.css")).mtimeMs).toString(36); } catch {} return v; };
const started = Date.now().toString(36);
export const page = (name, data) => theme(name, { version: `${started}-${assets()}`, ...data });

export const postPage = (e, extra = {}) => page(e.kind === "post" ? "post.njk" : "page.njk", {
  title: e.title, path: e.url, description: e.about, image: e.image, entry: e, sections: sections(e.html), ...extra });

export function notFound(ctx) {
  send(ctx, 404, html, page("404.njk", { title: "Page not found", path: ctx.url.pathname }), { ...publicHeaders, "cache-control": "no-store" });
}

const list = (ctx, path, title, posts) => send(ctx, 200, html, keep(path, () => page("list.njk", { title: path === "/" ? "" : title, heading: title, path, posts: posts() })), fresh);

export const publicRoutes = [
  ["GET", /^\/$/, (ctx) => list(ctx, "/", getSettings().description, livePosts)],
  ["GET", /^\/tag\/([^/]+)\/$/, (ctx, slug) => {
    const tag = tagsOf(livePosts()).find((t) => t.slug === slug);
    if (!tag) return notFound(ctx);
    list(ctx, `/tag/${encodeURIComponent(slug)}/`, tag.name, () => tag.posts);
  }],
  ["GET", /^\/author\/([^/]+)\/$/, (ctx, slug) => {
    const { authorSlug, authorName } = getSettings();
    if (slug !== authorSlug) return notFound(ctx);
    list(ctx, `/author/${encodeURIComponent(slug)}/`, authorName, livePosts);
  }],
  ["GET", /^\/search\/$/, (ctx) => {
    const query = (ctx.url.searchParams.get("q") || "").trim().slice(0, 100);
    const results = search(query).map((e) => ({ ...e, about: escapeHtml(e.found).replace(/\x01/g, "<mark>").replace(/\x02/g, "</mark>") }));
    send(ctx, 200, html, page("search.njk", { title: "Search", path: "/search/", query, results }), fresh);
  }],
  ["GET", /^\/(feed\.xml|rss\/)$/, (ctx) => send(ctx, 200, xml, keep("feed", () => theme("feed.njk", { posts: livePosts().slice(0, 15) })), fresh)],
  ["GET", /^\/sitemap\.xml$/, (ctx) => send(ctx, 200, xml, keep("sitemap", () => {
    const posts = livePosts();
    return theme("sitemap.njk", { posts, pages: entries("page").filter((e) => e.live), tags: tagsOf(posts) });
  }), fresh)],
  ["GET", /^\/robots\.txt$/, (ctx) => send(ctx, 200, "text/plain; charset=utf-8", `User-agent: *\nDisallow: /admin\n\nSitemap: ${getSettings().url}/sitemap.xml\n`, fresh)],
  ["GET", /^\/health$/, (ctx) => send(ctx, 200, "text/plain", "ok", { "cache-control": "no-store" })],
  ["GET", /^\/custom\.css$/, (ctx) => send(ctx, 200, "text/css; charset=utf-8", getSettings().customCss, fresh)],
  ["GET", /^\/theme\/([a-z0-9_-]+\.(?:css|js|svg|png|ico|woff2|webp|jpg))$/i, (ctx, name) => sendFile(ctx, join(config.themeDir, name), { trusted: true }) || notFound(ctx)],
  ["GET", /^\/content\/.+$/, (ctx) => {
    const path = mediaPath(ctx.url.pathname);
    if (!path || !sendFile(ctx, path, { cache: "public, max-age=604800" })) notFound(ctx);
  }],
  ["GET", /^\/page\/\d+\/$/, (ctx) => redirect(ctx, "/", 301)], // the old blog split its list into pages
  ["GET", /^\/([^/]+)\/$/, (ctx, slug) => {
    const e = liveEntry(slug);
    if (e) return send(ctx, 200, html, keep(e.url, () => postPage(e)), fresh);
    const to = redirectFor(slug);
    if (to && liveEntry(to)) return redirect(ctx, `/${encodeURIComponent(to)}/`, 301);
    notFound(ctx);
  }],
];
