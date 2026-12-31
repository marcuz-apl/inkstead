// Everything under /admin.
import { join } from "node:path";
import * as auth from "./auth.js";
import { backUpNow, backupState, saveBackupChoices } from "./backup.js";
import * as talk from "./comments.js";
import { appVersion, config } from "./config.js";
import { render } from "./markdown.js";
import { saveMadeIcons } from "./icon.js";
import { groupHints, groupedMedia, groups, moveMedia } from "./media.js";
import { backupFiles, countNow, forget, receive, restoreBlog, restoreUpload, savedBackup, savedBackups } from "./restore.js";
import * as content from "./content.js";
import { UserError } from "./errors.js";
import { checkMail, mailState, saveMail, testMail } from "./mail.js";
import { adminHeaders, clientOf, cookies, fromOwnPage, readBody, readForm, readJson, redirect, send, sendFile } from "./http.js";
import { postPage, sitePreview } from "./public.js";
import { getSettings, keptTags, refreshSettings, saveSettings, withSettings, saveTagInfo, tagInfo } from "./settings.js";
import { adminPage } from "./templates.js";
import { viewReport, viewsBySlug } from "./views.js";
import { zip } from "./zip.js";

const started = Date.now().toString(36);
const show = (ctx, name, data = {}, status = 200) =>
  send(ctx, status, "text/html; charset=utf-8", adminPage(name, { user: ctx.session?.username, version: started, appVersion, done: messages[ctx.url.searchParams.get("done")], undo: /^\d+(-\d+)*$/.test(ctx.url.searchParams.get("undo") || "") && ctx.url.searchParams.get("undo"), place: ctx.url.pathname, settingsMenu, mfa: ctx.session?.mfa, waiting: ctx.session && talk.waitingComments(), counts: ctx.session && countStates(content.entries("post")), status: ctx.url.searchParams.get("status"), ...data }), adminHeaders);
const json = (ctx, value, status = 200) => send(ctx, status, "application/json", JSON.stringify(value), adminHeaders);
const go = (ctx, to, headers = {}) => redirect(ctx, to, 303, { ...adminHeaders, ...headers });

// The menu of the settings. Each group is one page, and each item is one card on it, with the same name and in the same order.
// "words" also find it in the search. A test compares this with the pages.
const settingsMenu = [
  { id: "general", name: "General settings", url: "/admin/settings/general", items: [
    { id: "blog", name: "Title and tagline", icon: "title", words: "name web address url description" },
    { id: "time", name: "Language and time zone", icon: "clock", words: "date" },
    { id: "sharing", name: "Meta data", icon: "layers", words: "seo search sharing image description preview" },
    { id: "socialLinks", name: "Social accounts", icon: "link", words: "links email linkedin x" },
    { id: "counting", name: "Analytics", icon: "trend", words: "page views count statistics privacy" },
    { id: "talk", name: "Likes and comments", icon: "chat", words: "guests reply approve spam off" }] },
  { id: "site", name: "Site design", url: "/admin/settings/site", items: [
    { id: "design", name: "Design and branding", icon: "brush", words: "home page hero cover picture list cards logo icon colour accent header announcement footer text copyright" },
    { id: "menu", name: "Main menu", icon: "menu", words: "navigation links header" },
    { id: "footerMenu", name: "Footer menu", icon: "line", words: "navigation links" },
    { id: "css", name: "Extra CSS", icon: "css", words: "design style" }] },
  { id: "account", name: "Account", url: "/admin/account", items: [
    { id: "password", name: "Password", icon: "key", words: "sign in" },
    { id: "mfa", name: "Two-step sign-in", icon: "shield", words: "mfa authenticator qr code recovery" },
    { id: "devices", name: "Signed-in devices", icon: "device", words: "sessions sign out" }] },
  { id: "advanced", name: "Advanced", url: "/admin/settings/advanced", items: [
    { id: "backup", name: "Backup and restore", icon: "download", words: "zip export import automatic schedule every day night week" },
    { id: "email", name: "Email posting", icon: "mail", words: "resend gmail cloudflare worker env app password imap mailbox post by mail secret sender publish automatically schedule check interval" },
    { id: "code", name: "Added code", icon: "code", words: "head script html injection" }] },
];

const messages = {
  "moved-file": "The file is in the other group now. Its address stays the same.",
  "restored-blog": "The blog is back as it was in the backup. The blog from before is kept under Backup and restore.",
  backups: "Automatic backups are saved.", approved: "The comment is on the blog now.", hidden: "The comment is off the blog, and waits here again.", replied: "Your answer is on the blog.", "comment-deleted": "Deleted.",
  settings: "Settings saved.", email: "Email posting is saved.", "email-looked": "The blog looked for new emails.", password: "Password changed. Other devices were signed out.", devices: "Other devices were signed out.", device: "That device was signed out.",
  "mfa-off": "Two-step sign-in is off.", revoked: "The phone was unlinked and other devices were signed out. Link your new phone here.", required: "Two-step sign-in is now required for everyone.", optional: "Two-step sign-in is now optional.",
  recovered: "You signed in with a recovery code, which no longer works. If your phone is lost, revoke it below.",
  trashed: "Moved to the trash.", restored: "Restored.", deleted: "Deleted for good.", tag: "Tag updated.", "tag-added": "Tag added.", "tag-deleted": "Tag deleted. Posts with no other tag are now under Untagged.", bulk: "Done.",
};

// ---- Session cookie -------------------------------------------------------
// Sent only under /admin, unreadable by scripts, and marked Secure when the browser itself is on
// https. The browser's Origin says so; the proxy's idea of it isn't used.
const names = { true: "__Secure-inkstead", false: "inkstead" };
const onHttps = (req) => /^https:/i.test(req.headers.origin || "");
const cookie = (req, value, maxAge, what = "") =>
  `${names[onHttps(req)]}${what}=${value}; Path=/admin; HttpOnly; SameSite=Lax${onHttps(req) ? "; Secure" : ""}${maxAge === null ? "" : `; Max-Age=${maxAge}`}`;
const sessionOf = (req) => { const c = cookies(req); return auth.findSession(c[names.true]) || auth.findSession(c[names.false]); };
// A second cookie marks a device that has signed in before, so that strangers can't lock it out. See src/auth.js.
const deviceOf = (req) => { const c = cookies(req); return c[`${names.true}-device`] || c[`${names.false}-device`]; };
const newSession = (ctx, userId, remember) => {
  const { token, own, maxAge } = auth.startSession(userId, { remember, known: deviceOf(ctx.req), device: ctx.req.headers["user-agent"] || "Unknown" });
  return { "set-cookie": [cookie(ctx.req, token, maxAge), cookie(ctx.req, own, 365 * 86_400, "-device")] };
};
const safeNext = (next) => (/^\/admin(\/[\w\-/%]*)?$/.test(next || "") ? next : "/admin");

// ---- Guards ---------------------------------------------------------------

const ownPage = (ctx) => { if (!fromOwnPage(ctx.req, getSettings().url)) throw new UserError("This request came from another site, so it was refused.", 403); };

// Pages and forms: ask to sign in first, and show mistakes on a page.
// With "whileSettingUp", also open to someone who still has to set up two-step sign-in.
const page = (work, whileSettingUp = false) => async (ctx, ...args) => {
  ctx.session = sessionOf(ctx.req);
  if (!ctx.session) return go(ctx, auth.hasAdmin() ? `/admin/login?next=${encodeURIComponent(ctx.req.method === "GET" ? ctx.url.pathname : "/admin")}` : "/admin/setup");
  if (!whileSettingUp && auth.mustSetUpMfa(ctx.session)) return go(ctx, "/admin/account/mfa");
  try {
    if (ctx.req.method === "POST") ownPage(ctx);
    return await work(ctx, ...args);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    show(ctx, "error.njk", { title: "That didn't work", message: e.message }, e.status);
  }
};
// Requests made by the editor's script: answer in JSON.
const api = (work) => async (ctx, ...args) => {
  try {
    ctx.session = sessionOf(ctx.req);
    if (!ctx.session) throw new UserError("You are signed out.", 401, "signed-out");
    if (auth.mustSetUpMfa(ctx.session)) throw new UserError("Set up two-step sign-in first, under Settings, Account.", 403);
    if (ctx.req.method !== "GET") ownPage(ctx);
    json(ctx, await work(ctx, ...args));
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    json(ctx, { error: e.message, code: e.code }, e.status);
  }
};
// The sign-in and setup pages, which work without a session.
const open = (name, title, work) => async (ctx) => {
  const form = {};
  try {
    ownPage(ctx);
    Object.assign(form, await readForm(ctx.req));
    await work(ctx, form);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    show(ctx, name, { title, error: e.message, username: form.username, next: safeNext(form.next), ticket: form.ticket }, e.status);
  }
};

// ---- Pages ----------------------------------------------------------------

// Tags of posts, and tags made on the Tags page that no post has yet.
const allTags = () => {
  const used = content.tagsOf(content.entries("post")), slugs = new Set(used.map((t) => t.slug));
  return [...used, ...keptTags().filter((t) => !slugs.has(t.slug)).map((t) => ({ ...t, posts: [] }))].sort((a, b) => a.name.localeCompare(b.name));
};
const noTag = "-"; // stands for "Untagged" in the address of the post list; no real tag can have it
const checkTagName = (name) => {
  if (!content.slugify(name)) throw new UserError("Type a name for the tag, with at least one letter or number.");
  if (name.includes(",")) throw new UserError("A tag can't hold a comma, since commas separate tags.");
  if (content.slugify(name) === "untagged") throw new UserError("Posts without a tag are already listed as Untagged. Choose another name.");
};
function tagsPage(ctx, error, name) {
  const posts = content.entries("post");
  const tags = allTags().map((t) => ({ ...t, info: tagInfo(t.slug), only: t.posts.filter((p) => p.tags.every((x) => content.slugify(x) === t.slug)).length }));
  show(ctx, "tags.njk", { title: "Tags", section: "tags", tags, untagged: posts.filter((p) => !p.tags.length).length, name, error: error?.message }, error?.status || 200);
}

const renderBody = ({ body, noHtml }) => render(String(body || ""), noHtml === true);

const kindOf = { posts: "post", pages: "page" };

const stateOf = (e) => (e.draft ? "draft" : e.scheduled ? "scheduled" : "published");
const states = ["draft", "scheduled", "published"];
const countStates = (items) => Object.fromEntries(states.map((s) => [s, items.filter((e) => stateOf(e) === s).length]));

const periods = { 7: "Last 7 days", 30: "Last 30 days", 90: "Last 90 days", 365: "Last 12 months" };

function overviewPage(ctx) {
  const asked = ctx.url.searchParams.get("days"), days = Object.hasOwn(periods, asked) ? Number(asked) : 30;
  const every = [...content.entries("post"), ...content.entries("page")];
  const bySlug = new Map(every.map((e) => [e.slug, e]));
  const report = viewReport(days), views = viewsBySlug(), latest = content.livePosts()[0];
  report.top = report.top.map((t) => ({ ...t, entry: bySlug.get(t.slug) })).filter((t) => t.entry);
  show(ctx, "overview.njk", { title: "Analytics", section: "overview", report,
    drafts: every.filter((e) => e.draft).sort((a, b) => b.mtime - a.mtime).slice(0, 5), scheduled: every.filter((e) => e.scheduled).sort((a, b) => a.date - b.date),
    broken: every.filter((e) => e.error), doubles: content.doubles, periods: Object.entries(periods), author: getSettings().authorName,
    latest: latest && { ...latest, talk: talk.talkOf(latest), views: views.get(latest.slug) || 0 } });
}

const sorts = { newest: "Newest first", oldest: "Oldest first", changed: "Recently changed", title: "Title", views: "Most viewed" };

function listPage(ctx, section) {
  const kind = kindOf[section];
  const every = content.entries(kind);
  const param = (name) => (ctx.url.searchParams.get(name) || "").trim();
  const query = param("q"), status = param("status"), tag = param("tag"), featured = param("featured") === "yes";
  const sort = Object.hasOwn(sorts, param("sort")) ? param("sort") : "";
  const views = viewsBySlug();
  let items = query ? content.search(query, { onlyLive: false }).filter((e) => e.kind === kind) : every;
  items = items.map((e) => ({ ...e, about: e.about, state: stateOf(e), views: views.get(e.slug) || 0 }));
  if (status) items = items.filter((e) => e.state === status);
  if (tag === noTag) items = items.filter((e) => !e.tags.length);
  else if (tag) items = items.filter((e) => e.tags.some((t) => content.slugify(t) === tag));
  if (featured) items = items.filter((e) => e.featured);
  const order = { newest: (a, b) => b.date - a.date, oldest: (a, b) => a.date - b.date, changed: (a, b) => b.mtime - a.mtime, title: (a, b) => a.title.localeCompare(b.title), views: (a, b) => b.views - a.views }[sort];
  if (order) items.sort(order); // a search without a chosen order stays sorted by how well it matches
  show(ctx, "list.njk", { title: kind === "post" ? "Posts" : "Pages", author: getSettings().authorName, section, kind, items, query, status, tag, featured, sort, sorts: Object.entries(sorts), tags: allTags(), untagged: every.filter((e) => !e.tags.length).length, count: countStates(every), total: every.length, here: ctx.url.search });
}

function editPage(ctx, kind, slug) {
  const e = slug && content.entry(kind, slug);
  if (slug && !e) throw new UserError(`This ${kind} no longer exists.`, 404);
  const state = e
    ? { kind, slug: e.slug, hash: e.hash, title: e.title === e.slug && e.error ? "" : e.title, date: e.dated ? e.date : null, tags: e.tags, image: e.image, imageAlt: e.imageAlt, description: e.description, draft: e.draft, body: e.body,
      noHtml: !!e.noHtml, featured: e.featured, hideHeader: e.hideHeader, commentsOff: e.commentsOff, imageCaption: e.imageCaption, seoTitle: e.seoTitle, seoDescription: e.seoDescription, canonical: e.canonical,
      autoSlug: e.draft && e.slug === content.slugify(e.title) }
    : { kind, slug: "", hash: "", title: "", date: null, tags: [], image: "", imageAlt: "", description: "", draft: true, body: "",
      featured: false, hideHeader: false, commentsOff: false, imageCaption: "", seoTitle: "", seoDescription: "", canonical: "", autoSlug: true };
  if (e?.error && !e.body) state.body = content.readSource(kind, slug) || "";
  show(ctx, "edit.njk", { title: e ? e.title : `New ${kind}`, section: content.kinds[kind], kind, fileError: e?.error, state, tagNames: allTags().map((t) => t.name) });
}

const deviceName = (ua) => {
  const browser = [["Edg/", "Edge"], ["OPR/", "Opera"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]].find(([k]) => ua.includes(k))?.[1] || "Unknown browser";
  const system = [["Windows", "Windows"], ["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Mac OS", "Mac"], ["Linux", "Linux"]].find(([k]) => ua.includes(k))?.[1] || "unknown device";
  return `${browser} on ${system}`;
};

export const adminRoutes = [
  ["GET", /^\/admin\/assets\/([a-z-]+\.(?:css|js|woff2))$/, (ctx, name) => { if (!sendFile(ctx, join(config.adminDir, "assets", name), { trusted: true, cache: "no-cache" })) throw new UserError("Not found", 404); }],

  // Setup and sign-in
  ["GET", /^\/admin\/setup\/?$/, (ctx) => (auth.hasAdmin() ? go(ctx, "/admin/login") : (auth.prepareSetup(), show(ctx, "setup.njk", { title: "Create your admin sign-in" })))],
  ["POST", /^\/admin\/setup\/?$/, open("setup.njk", "Create your admin sign-in", async (ctx, form) => {
    if (form.password !== form.again) throw new UserError("The two passwords are not the same.");
    const id = await auth.createAdmin({ ...form, client: clientOf(ctx.req) });
    refreshSettings();
    go(ctx, "/admin", newSession(ctx, id, true));
  })],
  ["GET", /^\/admin\/login\/?$/, (ctx) => {
    if (!auth.hasAdmin()) return go(ctx, "/admin/setup");
    if (sessionOf(ctx.req)) return go(ctx, "/admin");
    show(ctx, "login.njk", { title: "Sign in", next: safeNext(ctx.url.searchParams.get("next")) });
  }],
  ["POST", /^\/admin\/login\/?$/, open("login.njk", "Sign in", async (ctx, form) => {
    const { userId, needsCode } = await auth.signIn({ ...form, client: clientOf(ctx.req), device: deviceOf(ctx.req) });
    const next = safeNext(form.next), remember = form.remember === "on";
    if (needsCode) return show(ctx, "login-code.njk", { title: "Enter your code", ticket: auth.startTicket(userId, { next, remember }) });
    go(ctx, next, newSession(ctx, userId, remember));
  })],
  ["GET", /^\/admin\/login\/code$/, (ctx) => go(ctx, "/admin/login")],
  ["POST", /^\/admin\/login\/code$/, open("login-code.njk", "Enter your code", (ctx, form) => {
    if (!auth.findTicket(form.ticket)) return show(ctx, "login.njk", { title: "Sign in", next: "/admin", error: "That took too long. Sign in again." }, 401);
    const { userId, next, remember } = auth.finishSignIn(form.ticket, { ...form, client: clientOf(ctx.req), device: deviceOf(ctx.req) });
    go(ctx, form.recovery ? "/admin/account?done=recovered" : next, newSession(ctx, userId, remember));
  })],
  ["POST", /^\/admin\/logout$/, page((ctx) => { auth.endSession(ctx.session.id); go(ctx, "/admin/login", { "set-cookie": cookie(ctx.req, "", 0) }); }, true)],

  // Posts and pages
  ["GET", /^\/admin\/?$/, page(overviewPage)],
  // The profile is a window over any page. Its old address opens it over the first one.
  ["GET", /^\/admin\/(?:settings\/)?profile$/, page((ctx) => go(ctx, "/admin?profile"))],
  ["POST", /^\/admin\/api\/profile$/, api(async (ctx) => {
    const form = await readJson(ctx.req);
    saveSettings(Object.fromEntries(["authorName", "authorSlug", "authorBio", "authorImage"].filter((k) => k in form).map((k) => [k, form[k]])));
    const { authorName, authorSlug, authorBio, authorImage } = getSettings();
    return { authorName, authorSlug, authorBio, authorImage };
  })],
  ["GET", /^\/admin\/members$/, page((ctx) => show(ctx, "members.njk", { title: "Members", section: "members" }))],
  ["GET", /^\/admin\/(posts|pages)\/?$/, page((ctx, section) => listPage(ctx, section))],
  ["GET", /^\/admin\/(posts|pages)\/new$/, page((ctx, section) => editPage(ctx, kindOf[section]))],
  ["GET", /^\/admin\/(posts|pages)\/edit\/([^/]+)$/, page((ctx, section, slug) => editPage(ctx, kindOf[section], slug))],
  ["GET", /^\/admin\/(posts|pages)\/view\/([^/]+)$/, page((ctx, section, slug) => {
    const e = content.entry(kindOf[section], slug);
    if (!e) throw new UserError("That no longer exists.", 404);
    send(ctx, 200, "text/html; charset=utf-8", postPage(e, { preview: true }), adminHeaders);
  })],
  ["POST", /^\/admin\/(posts|pages)\/trash\/([^/]+)$/, page((ctx, section, slug) => go(ctx, `/admin/${section}?done=trashed&undo=${content.trashEntry(kindOf[section], slug)}`))],

  ["POST", /^\/admin\/(posts|pages)\/bulk$/, page(async (ctx, section) => {
    const form = new URLSearchParams((await readBody(ctx.req, 1024 * 1024)).toString("utf8"));
    const results = content.bulk(kindOf[section], form.getAll("slug"), form.get("action") || "", form.get("value") || "");
    const back = new URLSearchParams(form.get("here") || "");
    back.delete("undo");
    back.set("done", form.get("action") === "trash" ? "trashed" : "bulk");
    if (form.get("action") === "trash") back.set("undo", results.join("-"));
    go(ctx, `/admin/${section}?${back}`);
  })],

  // The whole page as visitors would see it, with changes that aren't saved yet
  ["POST", /^\/admin\/api\/preview\/design$/, api(async (ctx) => {
    const { what, settings } = await readJson(ctx.req);
    const chosen = Object.fromEntries(settingsGroups.design.filter((k) => typeof settings?.[k] === "string").map((k) => [k, settings[k]]));
    return { html: withSettings(chosen, () => sitePreview(what)) };
  })],
  ["POST", /^\/admin\/api\/preview\/(post|page)$/, api(async (ctx, kind) => ({ html: postPage(content.unsaved(kind, await readJson(ctx.req))) }))],
  ["GET", /^\/admin\/api\/find$/, api((ctx) => {
    const q = (ctx.url.searchParams.get("q") || "").trim();
    const found = q ? content.search(q, { onlyLive: false }) : [...content.entries("post"), ...content.entries("page")].sort((a, b) => b.mtime - a.mtime);
    const tags = q ? allTags().filter((t) => t.name.toLowerCase().includes(q.toLowerCase())) : [];
    return [...found.slice(0, 8).map((e) => ({ title: e.title, note: `${e.kind}, ${stateOf(e)}`, url: `/admin/${content.kinds[e.kind]}/edit/${encodeURIComponent(e.slug)}` })),
      ...tags.slice(0, 4).map((t) => ({ title: t.name, note: "tag", url: `/admin/tags/${encodeURIComponent(t.slug)}` }))];
  })],
  ["POST", /^\/admin\/api\/save\/(post|page)$/, api(async (ctx, kind) => {
    const e = content.save(kind, await readJson(ctx.req));
    return { slug: e.slug, hash: e.hash, draft: e.draft, date: e.date, live: e.live, scheduled: e.scheduled, url: e.url };
  })],
  ["POST", /^\/admin\/api\/read-markdown$/, api(async (ctx) => content.readMarkdown(String((await readJson(ctx.req)).text || "")))],
  ["POST", /^\/admin\/api\/render$/, api(async (ctx) => ({ html: renderBody(await readJson(ctx.req)) }))],
  ["GET", /^\/admin\/api\/versions\/(post|page)\/([^/]+)$/, api((ctx, kind, slug) => content.versions(kind, slug))],
  ["GET", /^\/admin\/api\/version\/(\d+)$/, api((ctx, id) => content.version(Number(id)))],

  // Images and files
  ["GET", /^\/admin\/media\/?$/, page((ctx) => mediaPage(ctx))],
  ["POST", /^\/admin\/media\/move$/, page(async (ctx) => {
    const { url = "", to = "", group = "" } = await readForm(ctx.req);
    moveMedia(url, to);
    go(ctx, `/admin/media?${Object.hasOwn(groups, group) ? `group=${group}&` : ""}done=moved-file`);
  })],
  // For choosing a picture: the newest come first, the app icons last
  ["GET", /^\/admin\/api\/media$/, api(() => groupedMedia().sort((a, b) => !!a.app - !!b.app).map(({ url, name, image, video, group }) => ({ url, name, image, video, group })))],
  ["POST", /^\/admin\/api\/app-icons$/, api(async (ctx) => { const { icon, sizes } = await readJson(ctx.req); saveMadeIcons(icon, sizes); return { ok: true }; })],
  ["POST", /^\/admin\/api\/upload$/, api(async (ctx) => content.addMedia(ctx.url.searchParams.get("name") || "file", await readBody(ctx.req, config.maxUploadBytes)))],
  ["POST", /^\/admin\/media\/trash$/, page(async (ctx) => go(ctx, `/admin/media?done=trashed&undo=${content.trashMedia((await readForm(ctx.req)).url || "")}`))],

  // Tags
  ["GET", /^\/admin\/tags\/?$/, page((ctx) => tagsPage(ctx))],
  ["POST", /^\/admin\/tags\/?$/, page(async (ctx) => {
    const name = ((await readForm(ctx.req)).name || "").trim(), slug = content.slugify(name);
    try {
      checkTagName(name);
      if (allTags().some((t) => t.slug === slug)) throw new UserError(`The tag ${name} already exists.`);
    } catch (e) { if (!(e instanceof UserError)) throw e; return tagsPage(ctx, e, name); }
    saveTagInfo(slug, slug, { name, description: "", image: "" });
    go(ctx, "/admin/tags?done=tag-added");
  })],
  ["GET", /^\/admin\/tags\/([^/]+)$/, page((ctx, slug) => {
    const tag = allTags().find((t) => t.slug === slug);
    if (!tag) throw new UserError("This tag no longer exists.", 404);
    show(ctx, "tag.njk", { title: tag.name, section: "tags", tag, info: tagInfo(slug) });
  })],
  ["POST", /^\/admin\/tags\/([^/]+)$/, page(async (ctx, slug) => {
    const form = await readForm(ctx.req);
    const remove = form.action === "remove", name = (form.name || "").trim();
    if (!remove) checkTagName(name);
    const image = (form.image || "").trim();
    if (image && !/^(\/(?!\/)|https:\/\/)/i.test(image)) throw new UserError("The image address must start with / or https://");
    const tag = allTags().find((t) => t.slug === slug);
    if (!tag) throw new UserError("This tag no longer exists.", 404);
    if (remove) {
      const undo = content.trashTag(tag, tagInfo(slug));
      saveTagInfo(slug, "");
      return go(ctx, `/admin/tags?done=tag-deleted&undo=${undo}`);
    }
    if (name !== tag.name || tag.posts.some((p) => !p.tags.includes(name))) content.changeTag(slug, name);
    saveTagInfo(slug, content.slugify(name), { name, description: (form.description || "").trim(), image });
    go(ctx, `/admin/tags?done=tag`);
  })],

  // Trash
  ["GET", /^\/admin\/trash\/?$/, page((ctx) => show(ctx, "trash.njk", { title: "Trash", section: "trash", items: content.trash() }))],
  // One, or several joined with "-" after a list was moved to the trash
  ["POST", /^\/admin\/trash\/restore\/(\d+(?:-\d+)*)$/, page(async (ctx, ids) => {
    const back = safeNext((await readForm(ctx.req)).back || "/admin/trash");
    for (const id of ids.split("-")) {
      const tag = content.restore(Number(id));
      if (tag && !keptTags().some((t) => t.slug === tag.slug)) saveTagInfo(tag.slug, tag.slug, { ...tag.info, name: tag.name });
    }
    go(ctx, `${back}?done=restored`);
  })],
  ["POST", /^\/admin\/trash\/delete\/(\d+)$/, page((ctx, id) => { content.deleteForever(Number(id)); go(ctx, "/admin/trash?done=deleted"); })],

  // Comments
  ["GET", /^\/admin\/comments$/, page((ctx) => {
    const count = talk.countComments(), asked = ctx.url.searchParams.get("state"), state = ["waiting", "shown"].includes(asked) ? asked : count.waiting || !count.shown ? "waiting" : "shown";
    show(ctx, "comments.njk", { title: "Comments", section: "comments", count, state, items: talk.listComments(state).map((c) => ({ ...c, post: content.entry("post", c.slug) })) });
  })],
  ["POST", /^\/admin\/comments\/clear$/, page(async (ctx) => { talk.removeWaiting(Number((await readForm(ctx.req)).upTo) || 0); go(ctx, "/admin/comments?done=comment-deleted"); })],
  ["POST", /^\/admin\/comments\/(\d+)\/(approve|hide|delete|reply)$/, page(async (ctx, id, action) => {
    const form = await readForm(ctx.req), back = form.state === "shown" ? "shown" : "waiting";
    if (action === "approve") talk.approve(Number(id));
    else if (action === "hide") talk.hide(Number(id));
    else if (action === "delete") talk.removeComment(Number(id));
    else talk.reply(Number(id), form.text);
    go(ctx, `/admin/comments?state=${back}&done=${{ approve: "approved", hide: "hidden", delete: "comment-deleted", reply: "replied" }[action]}`);
  })],

  // Settings, account and backup
  ["GET", /^\/admin\/settings\/?$/, page((ctx) => go(ctx, "/admin/settings/general"))],
  // Where these were until version 0.5.0. A browser keeps the part after # by itself.
  ["GET", /^\/admin\/settings\/navigation$/, page((ctx) => go(ctx, "/admin/settings/site"))],
  ["GET", /^\/admin\/settings\/sharing$/, page((ctx) => go(ctx, "/admin/settings/general#sharing"))],
  ["GET", /^\/admin\/settings\/code$/, page((ctx) => go(ctx, "/admin/settings/advanced#code"))],
  ["POST", /^\/admin\/settings\/email$/, page(async (ctx) => {
    saveMail(await readForm(ctx.req));
    go(ctx, "/admin/settings/advanced?done=email#email");
  })],
  ["POST", /^\/admin\/settings\/email\/check$/, page(async (ctx) => { await checkMail(); go(ctx, "/admin/settings/advanced?done=email-looked#email"); })],
  ["POST", /^\/admin\/api\/email\/test$/, api(() => testMail())],
  ["POST", /^\/admin\/settings\/backup$/, page(async (ctx) => {
    saveBackupChoices(await readForm(ctx.req));
    go(ctx, "/admin/settings/advanced?done=backups#backup");
  })],
  // How it went is on the page
  ["POST", /^\/admin\/settings\/backup\/now$/, page(async (ctx) => { await backUpNow(); go(ctx, "/admin/settings/advanced#backup"); })],
  ["GET", /^\/admin\/settings\/([a-z]+)$/, page((ctx, group) => settingsPage(ctx, group))],
  ["POST", /^\/admin\/settings\/([a-z]+)$/, page(async (ctx, group) => {
    const all = await readForm(ctx.req);
    const form = Object.fromEntries((settingsGroups[group] || []).filter((k) => k in all).map((k) => [k, all[k]]));
    try { saveSettings(form); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      return settingsPage(ctx, group, form, e);
    }
    go(ctx, `/admin/settings/${group}?done=settings`);
  })],
  ["GET", /^\/admin\/account\/?$/, page((ctx) => accountPage(ctx))],
  ["POST", /^\/admin\/account\/password$/, page(async (ctx) => {
    const form = await readForm(ctx.req);
    try {
      if (form.password !== form.again) throw new UserError("The two new passwords are not the same.");
      await auth.changePassword(ctx.session, form, clientOf(ctx.req));
    } catch (e) { if (!(e instanceof UserError)) throw e; return accountPage(ctx, e); }
    go(ctx, "/admin/account?done=password");
  })],
  ["POST", /^\/admin\/account\/sign-out-others$/, page((ctx) => { auth.endOtherSessions(ctx.session.userId, ctx.session.id); go(ctx, "/admin/account?done=devices"); })],
  // Two-step sign-in
  ["GET", /^\/admin\/account\/mfa$/, page((ctx) => mfaPage(ctx), true)],
  ["POST", /^\/admin\/account\/mfa$/, page(async (ctx) => {
    const form = await readForm(ctx.req);
    let codes;
    try { codes = await auth.turnOnMfa(ctx.session, form, clientOf(ctx.req)); }
    catch (e) { if (!(e instanceof UserError)) throw e; return mfaPage(ctx, e); }
    show(ctx, "mfa-codes.njk", { title: "Save your recovery codes", section: "account", codes });
  }, true)],
  ["POST", /^\/admin\/account\/mfa\/(codes|off|revoke|require)$/, page(async (ctx, action) => {
    const form = await readForm(ctx.req), client = clientOf(ctx.req);
    try {
      if (action === "codes") return show(ctx, "mfa-codes.njk", { title: "Save your recovery codes", section: "account", codes: await auth.renewRecoveryCodes(ctx.session, form, client) });
      if (action === "off") { await auth.turnOffMfa(ctx.session, form, client); return go(ctx, "/admin/account?done=mfa-off"); }
      if (action === "revoke") { await auth.revokeMfa(ctx.session, form, client); return go(ctx, "/admin/account/mfa?done=revoked"); }
      await auth.requireMfa(ctx.session, form, client);
      go(ctx, `/admin/account?done=${auth.mfaRequired() ? "required" : "optional"}`);
    } catch (e) { if (!(e instanceof UserError)) throw e; accountPage(ctx, e); }
  })],
  // Restore: the file is sent and looked at first, and used after a yes
  ["POST", /^\/admin\/api\/restore$/, api((ctx) => receive(ctx.req))],
  ["POST", /^\/admin\/api\/restore\/([0-9a-f]{24})$/, api(async (ctx, id) => { await restoreUpload(id); return { ok: true }; })],
  ["POST", /^\/admin\/api\/restore\/([0-9a-f]{24})\/forget$/, api((ctx, id) => { forget(id); return { ok: true }; })],
  ["GET", /^\/admin\/backups\/([\w-]+\.zip)$/, page((ctx, name) => { sendFile(ctx, savedBackup(name), { cache: "no-store" }); })],
  ["POST", /^\/admin\/backups\/([\w-]+\.zip)\/restore$/, page(async (ctx, name) => {
    try { await restoreBlog(savedBackup(name)); } catch (e) { if (!(e instanceof UserError)) throw e; return settingsPage(ctx, "advanced", {}, e); }
    go(ctx, "/admin/settings/advanced?done=restored-blog#backup");
  })],
  ["GET", /^\/admin\/backup$/, page(async (ctx) => {
    ctx.res.writeHead(200, { ...adminHeaders, "content-type": "application/zip", "content-disposition": `attachment; filename="inkstead-${new Date().toISOString().slice(0, 10)}.zip"` });
    await zip(backupFiles(), ctx.res);
  })],

  ["GET", /^\/admin\/.*$/, page(() => { throw new UserError("There is no such page in the admin panel.", 404); })],
];

function mediaPage(ctx) {
  const all = groupedMedia(), asked = ctx.url.searchParams.get("group"), group = Object.hasOwn(groups, asked) ? asked : "";
  const parts = Object.entries(groups).map(([id, name]) => ({ id, name, hint: groupHints[id], items: all.filter((f) => f.group === id) }));
  show(ctx, "media.njk", { title: "Media", section: "media", group, groups, total: all.length, parts, shown: parts.filter((p) => (group ? p.id === group : p.items.length)), maxMb: config.maxUploadBytes / 1024 / 1024 });
}
function accountPage(ctx, error) {
  const devices = auth.sessions(ctx.session.userId).map((s) => ({ name: deviceName(s.device), at: s.created_at, current: s.token_hash === ctx.session.id }));
  show(ctx, "account.njk", { title: "Account", section: "account", devices, mfa: ctx.session.mfa, mfaRequired: auth.mfaRequired(), codesLeft: auth.recoveryCodesLeft(ctx.session), error: error?.message }, error?.status || 200);
}
function mfaPage(ctx, error) {
  if (ctx.session.mfa) return go(ctx, "/admin/account");
  const forced = auth.mfaRequired();
  show(ctx, "mfa-setup.njk", { title: "Set up two-step sign-in", section: "account", ...auth.mfaSetup(ctx.session), forced, account: ctx.session.username, ...(forced && { user: undefined }), error: error?.message }, error?.status || 200);
}

// What each settings page saves. The Design window belongs to Site design.
const settingsGroups = {
  general: ["title", "description", "url", "language", "timeZone", "seoTitle", "seoDescription", "shareImage", "socialLinks", "countViews", "likes", "comments"],
  site: ["menu", "footerMenu"],
  design: ["headerName", "iconColor", "home", "heroImage", "heroText", "accent", "logo", "icon", "announcement", "footer", "customCss"],
  advanced: ["codeHead", "codeFoot"],
};
function settingsPage(ctx, group, form = {}, error) {
  if (!Object.hasOwn(settingsGroups, group)) throw new UserError("There is no such page in the admin panel.", 404);
  show(ctx, group === "design" ? "design.njk" : "settings.njk", { title: settingsMenu.find((g) => g.id === group)?.name || "Design", section: "settings", group, form: { ...getSettings(), ...form },
    ...(group === "advanced" && { saved: savedBackups(), auto: backupState(), now: countNow(), mail: mailState() }), error: error?.message }, error?.status || 200);
}
