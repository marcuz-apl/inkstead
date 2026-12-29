// Everything under /admin.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import * as auth from "./auth.js";
import { config } from "./config.js";
import * as content from "./content.js";
import { UserError } from "./errors.js";
import { adminHeaders, clientOf, cookies, fromOwnPage, readBody, readForm, readJson, redirect, send, sendFile } from "./http.js";
import { render } from "./markdown.js";
import { postPage } from "./public.js";
import { getSettings, saveSettings } from "./settings.js";
import { adminPage } from "./templates.js";
import { zip } from "./zip.js";

const started = Date.now().toString(36);
const show = (ctx, name, data = {}, status = 200) =>
  send(ctx, status, "text/html; charset=utf-8", adminPage(name, { user: ctx.session?.username, version: started, done: messages[ctx.url.searchParams.get("done")], ...data }), adminHeaders);
const json = (ctx, value, status = 200) => send(ctx, status, "application/json", JSON.stringify(value), adminHeaders);
const go = (ctx, to, headers = {}) => redirect(ctx, to, 303, { ...adminHeaders, ...headers });

const messages = {
  settings: "Settings saved.", password: "Password changed. Other devices were signed out.", devices: "Other devices were signed out.", device: "That device was signed out.",
  trashed: "Moved to the trash.", restored: "Restored.", deleted: "Deleted for good.", tag: "Tag updated.",
};

// ---- Session cookie -------------------------------------------------------
// Sent only under /admin, unreadable by scripts, and marked Secure when the browser itself is on
// https. The browser's Origin says so; the proxy's idea of it isn't used.
const names = { true: "__Secure-anotes", false: "anotes" };
const onHttps = (req) => /^https:/i.test(req.headers.origin || "");
const cookie = (req, value, maxAge) =>
  `${names[onHttps(req)]}=${value}; Path=/admin; HttpOnly; SameSite=Lax${onHttps(req) ? "; Secure" : ""}${maxAge === null ? "" : `; Max-Age=${maxAge}`}`;
const sessionOf = (req) => { const c = cookies(req); return auth.findSession(c[names.true]) || auth.findSession(c[names.false]); };
const newSession = (ctx, userId, remember) => {
  const { token, maxAge } = auth.startSession(userId, { remember, device: ctx.req.headers["user-agent"] || "Unknown" });
  return { "set-cookie": cookie(ctx.req, token, maxAge) };
};
const safeNext = (next) => (/^\/admin(\/[\w\-/%]*)?$/.test(next || "") ? next : "/admin");

// ---- Guards ---------------------------------------------------------------

const ownPage = (ctx) => { if (!fromOwnPage(ctx.req, getSettings().url)) throw new UserError("This request came from another site, so it was refused.", 403); };

// Pages and forms: ask to sign in first, and show mistakes on a page.
const page = (work) => async (ctx, ...args) => {
  ctx.session = sessionOf(ctx.req);
  if (!ctx.session) return go(ctx, auth.hasAdmin() ? `/admin/login?next=${encodeURIComponent(ctx.req.method === "GET" ? ctx.url.pathname : "/admin")}` : "/admin/setup");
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
    show(ctx, name, { title, error: e.message, username: form.username, next: safeNext(form.next) }, e.status);
  }
};

// ---- Pages ----------------------------------------------------------------

const kindOf = { posts: "post", pages: "page" };

function listPage(ctx, section) {
  const kind = kindOf[section];
  const every = content.entries(kind);
  const query = (ctx.url.searchParams.get("q") || "").trim();
  const status = ctx.url.searchParams.get("status") || "";
  const tag = ctx.url.searchParams.get("tag") || "";
  const state = (e) => (e.draft ? "draft" : e.scheduled ? "scheduled" : "published");
  let items = query ? content.search(query, { onlyLive: false }).filter((e) => e.kind === kind) : every;
  items = items.map((e) => ({ ...e, state: state(e) }));
  if (status) items = items.filter((e) => e.state === status);
  if (tag) items = items.filter((e) => e.tags.some((t) => content.slugify(t) === tag));
  const count = Object.fromEntries(["published", "draft", "scheduled"].map((s) => [s, every.filter((e) => state(e) === s).length]));
  show(ctx, "list.njk", { title: kind === "post" ? "Posts" : "Pages", section, kind, items, query, status, tag, tags: content.tagsOf(every), count, total: every.length });
}

function editPage(ctx, kind, slug) {
  const e = slug && content.entry(kind, slug);
  if (slug && !e) throw new UserError(`This ${kind} no longer exists.`, 404);
  const state = e
    ? { kind, slug: e.slug, hash: e.hash, title: e.title === e.slug && e.error ? "" : e.title, date: e.dated ? e.date : null, tags: e.tags, image: e.image, imageAlt: e.imageAlt, description: e.description, draft: e.draft, body: e.body }
    : { kind, slug: "", hash: "", title: "", date: null, tags: [], image: "", imageAlt: "", description: "", draft: true, body: "" };
  if (e?.error && !e.body) state.body = readFileSync(join(config.contentDir, content.kinds[kind], `${slug}.md`), "utf8");
  show(ctx, "edit.njk", { title: e ? e.title : `New ${kind}`, section: content.kinds[kind], kind, fileError: e?.error, state, tagNames: content.tagsOf(content.entries("post")).map((t) => t.name) });
}

const deviceName = (ua) => {
  const browser = [["Edg/", "Edge"], ["OPR/", "Opera"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]].find(([k]) => ua.includes(k))?.[1] || "Unknown browser";
  const system = [["Windows", "Windows"], ["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Mac OS", "Mac"], ["Linux", "Linux"]].find(([k]) => ua.includes(k))?.[1] || "unknown device";
  return `${browser} on ${system}`;
};

function* backupFiles() {
  yield { name: "settings.json", read: () => Buffer.from(JSON.stringify(getSettings(), null, 2)) };
  for (const f of readdirSync(config.contentDir, { recursive: true, withFileTypes: true })) {
    const path = join(f.parentPath, f.name);
    const name = relative(config.contentDir, path).split(sep).join("/");
    if (f.isFile() && !name.startsWith(".")) yield { name: `content/${name}`, read: () => readFileSync(path) };
  }
}

export const adminRoutes = [
  ["GET", /^\/admin\/assets\/([a-z-]+\.(?:css|js))$/, (ctx, name) => { if (!sendFile(ctx, join(config.adminDir, "assets", name), { trusted: true, cache: "no-cache" })) throw new UserError("Not found", 404); }],

  // Setup and sign-in
  ["GET", /^\/admin\/setup\/?$/, (ctx) => (auth.hasAdmin() ? go(ctx, "/admin/login") : (auth.prepareSetup(), show(ctx, "setup.njk", { title: "Create your admin sign-in" })))],
  ["POST", /^\/admin\/setup\/?$/, open("setup.njk", "Create your admin sign-in", async (ctx, form) => {
    if (form.password !== form.again) throw new UserError("The two passwords are not the same.");
    const id = await auth.createAdmin({ ...form, client: clientOf(ctx.req) });
    go(ctx, "/admin", newSession(ctx, id, true));
  })],
  ["GET", /^\/admin\/login\/?$/, (ctx) => {
    if (!auth.hasAdmin()) return go(ctx, "/admin/setup");
    if (sessionOf(ctx.req)) return go(ctx, "/admin");
    show(ctx, "login.njk", { title: "Sign in", next: safeNext(ctx.url.searchParams.get("next")) });
  }],
  ["POST", /^\/admin\/login\/?$/, open("login.njk", "Sign in", async (ctx, form) => {
    const id = await auth.signIn({ ...form, client: clientOf(ctx.req) });
    go(ctx, safeNext(form.next), newSession(ctx, id, form.remember === "on"));
  })],
  ["POST", /^\/admin\/logout$/, page((ctx) => { auth.endSession(ctx.session.id); go(ctx, "/admin/login", { "set-cookie": cookie(ctx.req, "", 0) }); })],

  // Posts and pages
  ["GET", /^\/admin\/?$/, page((ctx) => listPage(ctx, "posts"))],
  ["GET", /^\/admin\/(posts|pages)\/?$/, page((ctx, section) => listPage(ctx, section))],
  ["GET", /^\/admin\/(posts|pages)\/new$/, page((ctx, section) => editPage(ctx, kindOf[section]))],
  ["GET", /^\/admin\/(posts|pages)\/edit\/([^/]+)$/, page((ctx, section, slug) => editPage(ctx, kindOf[section], slug))],
  ["GET", /^\/admin\/(posts|pages)\/view\/([^/]+)$/, page((ctx, section, slug) => {
    const e = content.entry(kindOf[section], slug);
    if (!e) throw new UserError("That no longer exists.", 404);
    send(ctx, 200, "text/html; charset=utf-8", postPage(e, { preview: true }), adminHeaders);
  })],
  ["POST", /^\/admin\/(posts|pages)\/trash\/([^/]+)$/, page((ctx, section, slug) => { content.trashEntry(kindOf[section], slug); go(ctx, `/admin/${section}?done=trashed`); })],

  ["POST", /^\/admin\/api\/save\/(post|page)$/, api(async (ctx, kind) => {
    const e = content.save(kind, await readJson(ctx.req));
    return { slug: e.slug, hash: e.hash, draft: e.draft, date: e.date, live: e.live, scheduled: e.scheduled, url: e.url };
  })],
  ["POST", /^\/admin\/api\/render$/, api(async (ctx) => ({ html: render(String((await readJson(ctx.req)).body || "")) }))],
  ["GET", /^\/admin\/api\/versions\/(post|page)\/([^/]+)$/, api((ctx, kind, slug) => content.versions(kind, slug))],
  ["GET", /^\/admin\/api\/version\/(\d+)$/, api((ctx, id) => content.version(Number(id)))],

  // Images and files
  ["GET", /^\/admin\/media\/?$/, page((ctx) => show(ctx, "media.njk", { title: "Images and files", section: "media", items: content.media(), maxMb: config.maxUploadBytes / 1024 / 1024 }))],
  ["GET", /^\/admin\/api\/media$/, api(() => content.media().map(({ url, name, image }) => ({ url, name, image })))],
  ["POST", /^\/admin\/api\/upload$/, api(async (ctx) => content.addMedia(ctx.url.searchParams.get("name") || "file", await readBody(ctx.req, config.maxUploadBytes)))],
  ["POST", /^\/admin\/media\/trash$/, page(async (ctx) => { content.trashMedia((await readForm(ctx.req)).url || ""); go(ctx, "/admin/media?done=trashed"); })],

  // Tags
  ["GET", /^\/admin\/tags\/?$/, page((ctx) => show(ctx, "tags.njk", { title: "Tags", section: "tags", tags: content.tagsOf(content.entries("post")) }))],
  ["POST", /^\/admin\/tags$/, page(async (ctx) => {
    const form = await readForm(ctx.req);
    if (form.action !== "remove" && !form.name?.trim()) throw new UserError("Type the new name for the tag.");
    content.changeTag(form.tag || "", form.action === "remove" ? "" : form.name);
    go(ctx, "/admin/tags?done=tag");
  })],

  // Trash
  ["GET", /^\/admin\/trash\/?$/, page((ctx) => show(ctx, "trash.njk", { title: "Trash", section: "trash", items: content.trash() }))],
  ["POST", /^\/admin\/trash\/(restore|delete)\/(\d+)$/, page((ctx, action, id) => {
    if (action === "restore") content.restore(Number(id)); else content.deleteForever(Number(id));
    go(ctx, `/admin/trash?done=${action === "restore" ? "restored" : "deleted"}`);
  })],

  // Settings, account and backup
  ["GET", /^\/admin\/settings\/?$/, page((ctx) => show(ctx, "settings.njk", { title: "Settings", section: "settings", form: getSettings() }))],
  ["POST", /^\/admin\/settings$/, page(async (ctx) => {
    const form = await readForm(ctx.req);
    try { saveSettings(form); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      return show(ctx, "settings.njk", { title: "Settings", section: "settings", form: { ...getSettings(), ...form }, error: e.message }, 400);
    }
    go(ctx, "/admin/settings?done=settings");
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
  ["GET", /^\/admin\/backup$/, page(async (ctx) => {
    ctx.res.writeHead(200, { ...adminHeaders, "content-type": "application/zip", "content-disposition": `attachment; filename="anotes-${new Date().toISOString().slice(0, 10)}.zip"` });
    await zip(backupFiles(), ctx.res);
  })],

  ["GET", /^\/admin\/.*$/, page(() => { throw new UserError("There is no such page in the admin panel.", 404); })],
];

function accountPage(ctx, error) {
  const devices = auth.sessions(ctx.session.userId).map((s) => ({ name: deviceName(s.device), at: s.created_at, current: s.token_hash === ctx.session.id }));
  show(ctx, "account.njk", { title: "Account and backup", section: "account", devices, error: error?.message }, error?.status || 200);
}
