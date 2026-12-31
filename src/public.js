// The pages everyone can see.
import { statSync } from "node:fs";
import { join } from "node:path";
import { appVersion, config } from "./config.js";
import { addComment, like, talkOf, talkVersion } from "./comments.js";
import { contentVersion, entries, liveEntry, livePosts, mediaPath, redirectFor, search, slugify, tagsOf } from "./content.js";
import { UserError } from "./errors.js";
import { clientOf, fromOwnPage, looserHeaders, publicHeaders, readForm, readJson, redirect, send, sendFile } from "./http.js";
import { escapeHtml, minutes, sections } from "./markdown.js";
import { appIcon, favicon, iconSvg, lighter, manifest } from "./icon.js";
import { getSettings, settingsVersion, tagInfo } from "./settings.js";
import { theme } from "./templates.js";
import { countView } from "./views.js";

const html = "text/html; charset=utf-8", xml = "application/xml; charset=utf-8";
const headers = () => { const s = getSettings(); return s.codeHead || s.codeFoot ? looserHeaders : publicHeaders; };
const fresh = () => ({ ...headers(), "cache-control": "no-cache" }); // may be stored, but is checked for changes each time

// XML allows no control characters, not even as &#11;. Text pasted from Word can hold one, and a reader then refuses the whole feed.
const feed = (name, data) => theme(name, data).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "");

// Finished pages are kept for up to 30 seconds, so a busy moment doesn't build the same page over and over.
const kept = new Map();
let keptFor = "";
function keep(key, build) {
  const now = [contentVersion.n, settingsVersion.n, talkVersion.n, ...["style.css", "site.js", "base.njk", "post.njk", "talk.njk", "list.njk", "page.njk", "card.njk"].map((f) => { try { return statSync(join(config.themeDir, f)).mtimeMs; } catch { return 0; } })].join();
  if (now !== keptFor || kept.size > 500) { kept.clear(); keptFor = now; }
  const found = kept.get(key);
  if (found && found.until > Date.now()) return found.text;
  const text = build();
  kept.set(key, { text, until: Date.now() + 30_000 });
  return text;
}

const assets = () => { let v = settingsVersion.n; try { v += "-" + Math.trunc(statSync(join(config.themeDir, "style.css")).mtimeMs).toString(36); } catch {} return v; };
const started = Date.now().toString(36);
export const page = (name, data) => theme(name, { appVersion, version: `${started}-${assets()}`, ...data });

export function postPage(e, extra = {}) {
  const posts = e.kind === "post" ? livePosts() : [], at = posts.findIndex((p) => p.slug === e.slug); // newest first
  const s = getSettings(), full = (url) => (url?.startsWith("/") ? s.url + url : url || undefined);
  const facts = e.kind === "post" && e.live && {
    "@context": "https://schema.org", "@type": "BlogPosting", headline: e.title, datePublished: new Date(e.date).toISOString(), description: e.seoDescription || e.about,
    image: full(e.image), url: s.url + e.url, author: { "@type": "Person", name: s.authorName }, keywords: e.tags.join(", ") || undefined };
  return page(e.kind === "post" ? "post.njk" : "page.njk", {
    title: e.title, seoTitle: e.seoTitle, path: e.url, canonical: e.canonical, description: e.seoDescription || e.about, image: e.image, ogType: e.kind === "post" ? "article" : "website",
    entry: e, minutes: minutes(e.html), sections: sections(e.html), facts, newer: at > 0 ? posts[at - 1] : null, older: at >= 0 ? posts[at + 1] : null, ...talkOf(e), ...extra });
}

export function notFound(ctx) {
  send(ctx, 404, html, page("404.njk", { title: "Page not found", path: ctx.url.pathname }), { ...headers(), "cache-control": "no-store" });
}

const listPage = (path, title, posts, extra = {}) => page("list.njk", { title: path === "/" ? "" : title, heading: title, path, posts: posts().map((p) => ({ ...p, about: p.about, minutes: minutes(p.html) })), ...extra });
const list = (ctx, path, ...rest) => send(ctx, 200, html, keep(path, () => listPage(path, ...rest)), fresh());
const homePage = () => {
  const { description, seoTitle, seoDescription } = getSettings();
  return listPage("/", description, livePosts, { home: true, seoTitle, description: seoDescription });
};

// The chosen colour, made lighter on a dark background so it stays readable.
const accentCss = () => { const { accent } = getSettings(); return accent ? `:root { --accent: light-dark(${accent}, color-mix(in oklab, ${accent} 55%, white)); }\n` : ""; };

const iconCss = () => { const { iconColor } = getSettings(); return iconColor ? `:root { --icon: light-dark(${iconColor}, ${lighter(iconColor)}); }\n` : ""; };

const ownCss = () => accentCss() + iconCss() + getSettings().customCss;

// A page of the blog with the settings of this moment, its own colours and CSS included. For the preview in the panel.
export function sitePreview(what) {
  const latest = livePosts()[0];
  const css = ownCss().replace(/<\/style/gi, "<\\/style");
  return (what === "post" && latest ? postPage(latest) : homePage()).replace(/<link[^>]*\/custom\.css[^>]*>/, () => `<style>${css}</style>`);
}

// A size that was never made: the picture itself has to do.
const sendIcon = (ctx, type, bytes) => (bytes ? send(ctx, 200, type, bytes, fresh()) : redirect(ctx, getSettings().icon, 302, { "cache-control": "no-cache" }));

function guest(ctx, slug) {
  if (!fromOwnPage(ctx.req, getSettings().url)) throw new UserError("This request came from another site, so it was refused.", 403);
  const e = liveEntry(slug);
  if (!e) throw new UserError("This post no longer exists.", 404);
  return e;
}

export const publicRoutes = [
  ["GET", /^\/$/, (ctx) => {
    countView(ctx.req, "");
    send(ctx, 200, html, keep("/", homePage), fresh());
  }],
  ["GET", /^\/tag\/([^/]+)\/$/, (ctx, slug) => {
    const tag = tagsOf(livePosts()).find((t) => t.slug === slug);
    if (!tag) return notFound(ctx);
    list(ctx, `/tag/${encodeURIComponent(slug)}/`, tag.name, () => tag.posts, { intro: tagInfo(slug).description, description: tagInfo(slug).description, image: tagInfo(slug).image });
  }],
  ["GET", /^\/author\/([^/]+)\/$/, (ctx, slug) => {
    const { authorSlug, authorName } = getSettings();
    if (slug !== authorSlug) return notFound(ctx);
    list(ctx, `/author/${encodeURIComponent(slug)}/`, authorName, livePosts, { intro: getSettings().authorBio, description: getSettings().authorBio, image: getSettings().authorImage });
  }],
  ["GET", /^\/search\/$/, (ctx) => {
    const query = (ctx.url.searchParams.get("q") || "").trim().slice(0, 100);
    const results = search(query).map((e) => ({ ...e, about: escapeHtml(e.found).replace(/\x01/g, "<mark>").replace(/\x02/g, "</mark>") }));
    send(ctx, 200, html, page("search.njk", { title: "Search", path: "/search/", query, results }), fresh());
  }],
  // For the search window in the header
  ["GET", /^\/search\.json$/, (ctx) => {
    const query = (ctx.url.searchParams.get("q") || "").trim().slice(0, 100), word = slugify(query);
    const tags = word ? tagsOf(livePosts()).filter((t) => t.slug.includes(word)).slice(0, 3) : [];
    const found = [...tags.map((t) => ({ title: t.name, about: `Tag with ${t.posts.length} post${t.posts.length === 1 ? "" : "s"}`, url: `/tag/${encodeURIComponent(t.slug)}/` })),
      ...search(query).slice(0, 8).map((e) => ({ title: e.title, about: e.found.replace(/[\x01\x02]/g, ""), url: e.url }))];
    send(ctx, 200, "application/json", JSON.stringify(found), fresh());
  }],
  // What the RSS link opens: the feed itself is only readable for programs
  ["GET", /^\/follow\/$/, (ctx) => send(ctx, 200, html, keep("follow", () => page("follow.njk", { title: "Follow this blog", path: "/follow/", posts: livePosts().slice(0, 5) })), fresh())],
  ["GET", /^\/(feed\.xml|rss\/)$/, (ctx) => send(ctx, 200, xml, keep("feed", () => feed("feed.njk", { posts: livePosts().slice(0, 15) })), fresh())],
  ["GET", /^\/sitemap\.xml$/, (ctx) => send(ctx, 200, xml, keep("sitemap", () => {
    const posts = livePosts();
    return feed("sitemap.njk", { posts, pages: entries("page").filter((e) => e.live), tags: tagsOf(posts) });
  }), fresh())],
  ["GET", /^\/robots\.txt$/, (ctx) => send(ctx, 200, "text/plain; charset=utf-8", `User-agent: *\nDisallow: /admin\n\nSitemap: ${getSettings().url}/sitemap.xml\n`, fresh())],
  ["GET", /^\/health$/, (ctx) => send(ctx, 200, "text/plain", "ok", { "cache-control": "no-store" })],
  ["GET", /^\/custom\.css$/, (ctx) => send(ctx, 200, "text/css; charset=utf-8", ownCss(), fresh())],
  ["GET", /^\/icon\.svg$/, (ctx) => send(ctx, 200, "image/svg+xml", iconSvg(getSettings().iconColor), fresh())],
  ["GET", /^\/icon-(32|48|180|192|512)\.png$/, (ctx, size) => sendIcon(ctx, "image/png", appIcon(Number(size)))],
  ["GET", /^\/favicon\.ico$/, (ctx) => sendIcon(ctx, "image/x-icon", favicon())],
  ["GET", /^\/site\.webmanifest$/, (ctx) => send(ctx, 200, "application/manifest+json", JSON.stringify(manifest()), fresh())],
  ["GET", /^\/theme\/([a-z0-9_-]+\.(?:css|js|svg|png|ico|woff2|webp|jpg))$/i, (ctx, name) => sendFile(ctx, join(config.themeDir, name), { trusted: true }) || notFound(ctx)],
  ["GET", /^\/content\/.+$/, (ctx) => {
    const path = mediaPath(ctx.url.pathname);
    if (!path || !sendFile(ctx, path, { cache: "public, max-age=604800" })) notFound(ctx);
  }],
  ["POST", /^\/api\/like\/([^/]+)$/, async (ctx, slug) => {
    const json = (status, value) => send(ctx, status, "application/json", JSON.stringify(value), { ...headers(), "cache-control": "no-store" });
    try { json(200, like(guest(ctx, slug), await readJson(ctx.req), clientOf(ctx.req))); }
    catch (e) { if (!(e instanceof UserError)) throw e; json(e.status, { error: e.message }); }
  }],
  // Works without any script: after a mistake the page comes back with what was written.
  ["POST", /^\/api\/comment\/([^/]+)$/, async (ctx, slug) => {
    const e = guest(ctx, slug), form = await readForm(ctx.req);
    try { addComment(e, form, clientOf(ctx.req)); }
    catch (error) {
      if (!(error instanceof UserError)) throw error;
      return send(ctx, error.status, html, postPage(e, { talkError: error.message, written: form }), { ...headers(), "cache-control": "no-store" });
    }
    redirect(ctx, `${e.url}?sent=1#comments`, 303, { "cache-control": "no-store" });
  }],
  ["GET", /^\/page\/\d+\/$/, (ctx) => redirect(ctx, "/", 301)], // the old blog split its list into pages
  ["GET", /^\/([^/]+)\/$/, (ctx, slug) => {
    const e = liveEntry(slug);
    if (e && ctx.url.searchParams.has("sent")) return send(ctx, 200, html, postPage(e, { sent: true }), { ...headers(), "cache-control": "no-store" });
    if (e) { countView(ctx.req, e.slug); return send(ctx, 200, html, keep(e.url, () => postPage(e)), fresh()); }
    const to = redirectFor(slug);
    if (to && liveEntry(to)) return redirect(ctx, `/${encodeURIComponent(to)}/`, 301);
    notFound(ctx);
  }],
];
