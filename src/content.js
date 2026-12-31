// Reads and writes the Markdown files, and keeps the copy in SQLite in step with them.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { isMap, parseDocument } from "yaml";
import { moveTalk, removeTalk } from "./comments.js";
import { config } from "./config.js";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";
import { withoutHiddenData } from "./photo.js";
import { plainText, render, renderInline, summary } from "./markdown.js";

export const kinds = { post: "posts", page: "pages" };
// A file may be in any folder below posts or pages; its name alone is the address. New posts go to posts/<year>/<month>.
const full = (path) => join(config.contentDir, path);
const pathOf = (kind, slug) => get("SELECT path FROM entries WHERE kind = ? AND slug = ?", kind, slug)?.path;
const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7).replace("-", "/"); // as in the date line of the file, which is in UTC
// Optional lines at the top of a file, beyond the basic ones. yes/no lines are left out when they are no.
const moreText = ["imageCaption", "seoTitle", "seoDescription", "canonical"], moreYesNo = ["featured", "hideHeader", "commentsOff"];
// A post that came by email has the line "html: false". Its HTML is shown as text, until the owner allows it.
const sha = (text) => createHash("sha256").update(text).digest("hex");

// At most 100 letters, and 200 bytes: file names on Linux have a limit of 255, and a Chinese letter takes three.
const short = (text) => { let out = "", bytes = 0, n = 0; for (const c of text) { bytes += Buffer.byteLength(c); if (++n > 100 || bytes > 200) break; out += c; } return out; };
export const slugify = (text) => short(text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}\s_-]/gu, " ").trim().replace(/[\s_-]+/g, "-")).replace(/^-+|-+$/g, "");
// Addresses the blog itself uses, plus file names Windows doesn't allow.
const reserved = /^(admin|author|content|feed|follow|health|page|robots|rss|search|sitemap|tag|theme|con|prn|aux|nul|com\d|lpt\d)$/;

// ---- Files ----------------------------------------------------------------

function split(source) {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const found = text.match(/^---\n([\s\S]*?\n)?---(?:\n|$)/);
  return found ? { head: found[1] || "", body: text.slice(found[0].length).replace(/^\n+/, "") } : { head: "", body: text };
}

export function parse(source, slug = "") {
  const { head, body } = split(source);
  const doc = parseDocument(head);
  if (doc.errors.length) throw new Error(doc.errors[0].message.split("\n")[0]);
  if (doc.contents && !isMap(doc.contents)) throw new Error("The part between the --- lines must be a list of name: value lines.");
  const data = doc.toJS() || {};
  const text = (v) => (v === null || v === undefined || typeof v === "object" ? "" : String(v).trim());
  const date = data.date === undefined ? NaN : new Date(text(data.date)).getTime();
  if (data.date !== undefined && Number.isNaN(date)) throw new Error(`"${text(data.date)}" is not a date. Use 2026-12-29T10:00:00Z.`);
  const tags = (Array.isArray(data.tags) ? data.tags : text(data.tags).split(",")).map(text).filter(Boolean);
  const more = Object.fromEntries([...moreText.map((k) => [k, text(data[k])]), ...moreYesNo.map((k) => [k, data[k] === true])]);
  return {
    ...more, noHtml: data.html === false, title: text(data.title) || slug, date, draft: data.draft === true, tags: [...new Set(tags)],
    image: text(data.image), imageAlt: text(data.imageAlt), description: text(data.description), body,
  };
}

// What the top of a Markdown file from somewhere else says, for text that is pasted or dropped into the editor.
// Other programs use other names for the same things. Nothing is saved here.
const alsoCalled = {
  title: ["title"], date: ["date", "publishdate", "published", "publishedat", "pubdate", "created", "createdat"], tags: ["tags", "tag", "categories", "category", "keywords"], description: ["description", "summary", "excerpt", "abstract"],
  slug: ["slug", "permalink"], image: ["image", "cover", "coverimage", "featuredimage", "featureimage", "thumbnail", "banner", "hero"], imageAlt: ["imagealt", "coveralt", "featureimagealt"], imageCaption: ["imagecaption", "featureimagecaption"],
  seoTitle: ["seotitle", "metatitle"], seoDescription: ["seodescription", "metadescription"], canonical: ["canonical", "canonicalurl"],
};
// "Title ##" is "Title". Done by hand, since a pattern for it needs minutes for a very long line of spaces.
function withoutHashes(title) {
  let end = title.length;
  while (title[end - 1] === "#") end--;
  return end === title.length || (end && !/\s/.test(title[end - 1])) ? title : title.slice(0, end).trimEnd();
}
export function readMarkdown(source) {
  const start = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/^\s*\n/, "");
  const { head, body } = split(start), found = {}, ignored = [];
  let rest = start, draft = false;
  if (head.trim()) {
    const doc = parseDocument(head);
    if (doc.errors.length && /^[\w-]+:/m.test(head)) return { error: doc.errors[0].message.split("\n")[0].replace(/:$/, "") };
    if (isMap(doc.contents)) {
      const text = (v) => (v === null || v === undefined || typeof v === "object" ? "" : String(v).trim());
      const one = (v) => (v && typeof v === "object" && !Array.isArray(v) ? text(v.url || v.src || v.image || v.path) : text(Array.isArray(v) ? v[0] : v));
      const tags = [];
      draft = doc.get("draft") === true;
      for (const [key, value] of Object.entries(doc.toJS() || {})) {
        const name = key.toLowerCase().replace(/[^a-z]/g, ""), field = Object.keys(alsoCalled).find((f) => alsoCalled[f].includes(name));
        if (field === "tags") tags.push(...(Array.isArray(value) ? value : text(value).split(",")).map((t) => (t && typeof t === "object" ? text(t.name) : text(t)).replace(/,/g, " ").replace(/^#/, "")).filter((t) => slugify(t)));
        else if (field === "slug") found.slug ||= slugify(text(value).split("/").filter(Boolean).at(-1) || "");
        else if (field) found[field] ||= field === "image" ? one(value) : text(value);
        else ignored.push(key);
      }
      if (tags.length) found.tags = [...new Map(tags.map((t) => [slugify(t), t])).values()];
      rest = body;
    }
  }
  // The first line as a title: "# Title", or "Title" with ==== below it. The page shows the title by itself.
  const [top, line, below = ""] = rest.match(/^\s*([^\n]*)(?:\n([^\n]*))?/), under = /^[^#>|\-\s]/.test(line) && /^=+[ \t]*$/.test(below);
  const heading = under ? plainText(renderInline(line)) : /^#[ \t]/.test(line) ? plainText(renderInline(withoutHashes(line.slice(1).trim()))) : "";
  const after = rest.slice(under || !below ? top.length : top.length - below.length);
  const isTitle = !!heading && (!found.title || slugify(found.title) === slugify(heading));
  for (const k of Object.keys(found)) if (!found[k]?.length) delete found[k];
  return { found: { ...(isTitle && { title: heading }), ...found }, ignored, draft, fromHeading: isTitle && !found.title, body: isTitle ? after.replace(/^\n+/, "") : rest, withHeading: rest };
}

// Changes only the fields we know, so anything else written by hand at the top of a file stays.
function compose(oldSource, fields) {
  const { head } = split(oldSource);
  const doc = parseDocument(head);
  if (!isMap(doc.contents)) doc.contents = doc.createNode({});
  const set = (key, value) => (value === "" || value === false ? doc.delete(key) : doc.set(key, value));
  set("title", fields.title);
  if (fields.date !== undefined) set("date", fields.date);
  if (fields.tags.length) doc.set("tags", doc.createNode(fields.tags, { flow: true })); else doc.delete("tags");
  set("image", fields.image);
  set("imageAlt", fields.imageAlt);
  set("description", fields.description);
  for (const [key, value] of Object.entries(fields.more)) set(key, value);
  if (fields.noHtml === true) doc.set("html", false); else if (fields.noHtml === false) doc.delete("html");
  set("draft", fields.draft);
  const text = `---\n${doc.toString({ lineWidth: 0, flowCollectionPadding: false })}---\n\n${fields.body.replace(/\r\n/g, "\n").trimEnd()}\n`;
  return oldSource.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
}

// Written beside the target first, so a crash can't leave half a file.
function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, content);
  renameSync(temp, path);
}

// ---- Index ----------------------------------------------------------------

export const contentVersion = { n: 0 };
let lastSync = 0;

// Two files with the same name in different folders want the same address. One is used, and the panel names the other.
export let doubles = [];
function findFiles(kind, known) {
  const found = new Map();
  for (const f of readdirSync(full(kinds[kind]), { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !f.name.endsWith(".md")) continue;
    const path = relative(config.contentDir, join(f.parentPath, f.name)).split(sep).join("/"), key = f.name.toLowerCase();
    if (/\/\./.test(path)) continue;
    found.set(key, [...(found.get(key) || []), path]);
  }
  return [...found.values()].map((paths) => {
    const used = paths.length > 1 && paths.find((p) => known.get(`${kind}/${basename(p, ".md")}`)?.path === p) || paths.sort()[0];
    return { slug: basename(used, ".md"), path: used, others: paths.filter((p) => p !== used) };
  });
}

// Compares the folders with the index. Cheap enough to do as pages are asked for, and unlike
// file watching it also works on network and Docker folders.
export function sync(force = false) {
  if (!force && Date.now() - lastSync < 1500) return;
  lastSync = Date.now();
  const known = new Map(all("SELECT id, kind, slug, path, mtime, size FROM entries").map((r) => [`${r.kind}/${r.slug}`, r]));
  const changed = [];
  doubles = [];
  for (const kind of Object.keys(kinds)) {
    for (const { slug, path, others } of findFiles(kind, known)) {
      let stat;
      try { stat = statSync(full(path)); } catch { continue; }
      const row = known.get(`${kind}/${slug}`);
      known.delete(`${kind}/${slug}`);
      for (const ignored of others) doubles.push({ slug, used: path, ignored });
      if (!row || row.path !== path || row.mtime !== stat.mtimeMs || row.size !== stat.size) changed.push({ kind, slug, path, stat, id: row?.id });
    }
  }
  if (!changed.length && !known.size) return;
  transaction(() => {
    for (const { id } of known.values()) { run("DELETE FROM entries WHERE id = ?", id); run("DELETE FROM search WHERE rowid = ?", id); }
    for (const c of changed) index(c);
  });
  contentVersion.n++;
}

function index({ kind, slug, path, stat, id }) {
  let source;
  try { source = readFileSync(full(path), "utf8"); } catch { return; }
  let e;
  try {
    e = parse(source, slug);
  } catch (error) {
    // A typo made by hand must not take a live post down: keep the last good copy and tell the admin.
    if (id) run("UPDATE entries SET path = ?, mtime = ?, size = ?, hash = ?, error = ? WHERE id = ?", path, stat.mtimeMs, stat.size, sha(source), error.message, id);
    else run("INSERT INTO entries (kind, slug, path, mtime, size, hash, title, date, draft, tags, image, image_alt, description, body, html, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, '[]', '', '', '', '', '', ?)",
      kind, slug, path, stat.mtimeMs, stat.size, sha(source), slug, Math.trunc(stat.mtimeMs), error.message);
    return;
  }
  const html = render(e.body, e.noHtml);
  const date = Number.isNaN(e.date) ? Math.trunc(stat.mtimeMs) : e.date;
  if (id) { run("DELETE FROM entries WHERE id = ?", id); run("DELETE FROM search WHERE rowid = ?", id); }
  const { lastInsertRowid } = run(
    "INSERT INTO entries (kind, slug, path, mtime, size, hash, title, date, dated, draft, tags, image, image_alt, description, featured, more, body, html, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')",
    kind, slug, path, stat.mtimeMs, stat.size, sha(source), e.title, date, Number.isNaN(e.date) ? 0 : 1, e.draft ? 1 : 0, JSON.stringify(e.tags), e.image, e.imageAlt, e.description, e.featured ? 1 : 0, JSON.stringify(Object.fromEntries([...moreText, ...moreYesNo, "noHtml"].map((k) => [k, e[k]]))), e.body, html);
  run("INSERT INTO search (rowid, title, tags, body) VALUES (?, ?, ?, ?)", lastInsertRowid, e.title, e.tags.join(" "), plainText(html));
}

// Brings posts that lie directly in the posts folder into the folder of their year and month: those of an
// older version or an old backup, and files added there by hand. Only the place changes, not the file.
export function tidy() {
  sync(true);
  for (const e of entries("post")) {
    if (e.path.split("/").length !== 2 || e.error) continue; // a mistake at the top may hide the date
    let to;
    try {
      const { birthtimeMs, mtimeMs } = statSync(full(e.path));
      to = `posts/${monthOf(e.dated ? e.date : Math.min(birthtimeMs || mtimeMs, mtimeMs))}/${basename(e.path)}`;
      if (existsSync(full(to))) continue;
      mkdirSync(dirname(full(to)), { recursive: true });
      renameSync(full(e.path), full(to));
    } catch (error) { console.error(`${e.path} stays where it is: ${error.message}`); }
  }
  sync(true);
}
// Folders of months without posts are removed again.
function dropEmpty(path) {
  for (let folder = dirname(path); /^(posts|pages)\/./.test(folder); folder = dirname(folder)) try { rmdirSync(full(folder)); } catch { return; }
}

// ---- Reading --------------------------------------------------------------

const shape = (row) => row && {
  ...row, ...JSON.parse(row.more), draft: !!row.draft, tags: JSON.parse(row.tags), imageAlt: row.image_alt, url: `/${encodeURIComponent(row.slug)}/`,
  scheduled: !row.draft && row.kind === "post" && row.date > Date.now(),
  get live() { return !this.draft && !this.scheduled; },
  get about() { return this.description || summary(this.html); },
};

export const entries = (kind) => all("SELECT * FROM entries WHERE kind = ? ORDER BY date DESC, slug", kind).map(shape);
export const livePosts = () => entries("post").filter((e) => e.live);
export const entry = (kind, slug) => shape(get("SELECT * FROM entries WHERE kind = ? AND slug = ?", kind, slug));
export const liveEntry = (slug) => [entry("post", slug), entry("page", slug)].find((e) => e?.live);

// An entry as the editor holds it, not saved: for the preview.
export function unsaved(kind, input) {
  const text = (key) => (typeof input[key] === "string" ? input[key].trim() : "");
  const at = new Date(text("date") || Date.now()).getTime();
  return shape({
    kind, slug: text("slug") || "preview", title: text("title") || "Untitled", date: Number.isNaN(at) ? Date.now() : at, draft: 1,
    tags: JSON.stringify((Array.isArray(input.tags) ? input.tags : []).map(String)), image: text("image"), image_alt: text("imageAlt"), description: text("description"),
    more: JSON.stringify(Object.fromEntries([...moreText.map((k) => [k, text(k)]), ...moreYesNo.map((k) => [k, input[k] === true])])), html: render(text("body"), input.noHtml === true),
  });
}

export function search(query, { onlyLive = true } = {}) {
  const words = query.match(/[\p{L}\p{N}]+/gu)?.slice(0, 10);
  if (!words) return [];
  const rows = all(
    `SELECT e.*, snippet(search, 2, char(1), char(2), '…', 28) AS found FROM search JOIN entries e ON e.id = search.rowid
     WHERE search MATCH ? ORDER BY bm25(search, 8, 4, 1) LIMIT 50`, words.map((w) => `"${w}"*`).join(" "));
  return rows.map(shape).filter((e) => !onlyLive || e.live);
}

export function tagsOf(posts) {
  const tags = new Map();
  for (const p of posts) for (const name of p.tags) {
    const slug = slugify(name);
    const tag = tags.get(slug) || { name, slug, posts: [] };
    tag.posts.push(p);
    tags.set(slug, tag);
  }
  return [...tags.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Writing --------------------------------------------------------------

// Saves made by themselves while someone types share one version per ten minutes, so they don't push out the others.
function keepVersion(kind, slug, source, auto = false) {
  const last = get("SELECT id, source, auto, saved_at FROM versions WHERE kind = ? AND slug = ? ORDER BY id DESC LIMIT 1", kind, slug);
  if (last?.source === source) return;
  if (auto && last?.auto && Date.now() - last.saved_at < 600_000) return void run("UPDATE versions SET source = ? WHERE id = ?", source, last.id);
  run("INSERT INTO versions (kind, slug, saved_at, source, auto) VALUES (?, ?, ?, ?, ?)", kind, slug, Date.now(), source, auto ? 1 : 0);
  run("DELETE FROM versions WHERE kind = ? AND slug = ? AND id NOT IN (SELECT id FROM versions WHERE kind = ? AND slug = ? ORDER BY id DESC LIMIT 50)", kind, slug, kind, slug);
}

export const readSource = (kind, slug) => { const path = pathOf(kind, slug); try { return path ? readFileSync(full(path), "utf8") : null; } catch { return null; } };
// Windows ignores case in file names, so an address that differs only in case is taken too.
const taken = (kind, slug) => !!get("SELECT 1 FROM entries WHERE kind = ? AND slug = ? COLLATE NOCASE", kind, slug);

function checkFree(slug, exceptKind, exceptSlug) {
  for (const kind of Object.keys(kinds)) {
    if (kind === exceptKind && slug === exceptSlug) continue;
    if (taken(kind, slug)) {
      // Changing only the case finds the file itself.
      if (kind === exceptKind && slug.toLowerCase() === exceptSlug?.toLowerCase()) continue;
      throw new UserError(`Another ${kind} already uses the address /${slug}/.`, 409, "slug");
    }
  }
}

// Finds an address nobody uses yet: my-post, my-post-2, my-post-3 …
function freeSlug(stem, kind, own) {
  for (let n = 1; ; n++) {
    const slug = n > 1 ? `${stem}-${n}` : stem;
    if (reserved.test(slug)) continue;
    if (own && slug === own) return slug;
    if (!Object.keys(kinds).some((k) => taken(k, slug) && !(k === kind && slug.toLowerCase() === own?.toLowerCase()))) return slug;
  }
}

// copyOf: start from another file, so lines written there by hand come along.
export function save(kind, input, { copyOf } = {}) {
  if (!Object.hasOwn(kinds, kind)) throw new UserError("Unknown kind.");
  const text = (key) => (typeof input[key] === "string" ? input[key].trim() : "");
  const oldSlug = text("oldSlug");
  const title = text("title");
  if (!title) throw new UserError("Give it a title first.");
  sync(true);
  let slug = text("slug");
  // A file made by hand may have a name this panel wouldn't choose. Leave it unless it was changed.
  const chooseSlug = !slug;
  if (!oldSlug || slug !== oldSlug) slug = slugify(slug || title);
  if (!slug) throw new UserError("Give it an address with at least one letter or number.");
  if (chooseSlug) slug = freeSlug(slug, kind, oldSlug);
  if (slug !== oldSlug && reserved.test(slug)) throw new UserError(`The address /${slug}/ is used by the blog itself. Choose another one.`);
  // A draft can go without a date; it then gets one at the moment it is published. Pages don't show a date.
  let date = "";
  if (kind === "page") date = undefined;
  else if (text("date") || input.draft !== true) {
    const at = new Date(text("date") || Date.now());
    if (Number.isNaN(at.getTime()) || at.getFullYear() > 9999) throw new UserError("That date isn't valid.");
    date = at.toISOString().replace(/\.\d+Z$/, "Z");
  }
  const tags = Array.isArray(input.tags) ? input.tags.filter((t) => typeof t === "string").map((t) => t.trim()).filter((t) => slugify(t)) : [];
  const image = text("image");
  if (image && !/^(\/(?!\/)|https:\/\/)/i.test(image)) throw new UserError("The image address must start with / or https://");

  const more = {};
  for (const k of moreText) if (typeof input[k] === "string") more[k] = text(k).replace(/\s+/g, " ");
  for (const k of moreYesNo) if (typeof input[k] === "boolean") more[k] = input[k];
  if (more.canonical && !/^https?:\/\/[^\s"<>]+$/i.test(more.canonical)) throw new UserError("The original address must start with https://");

  let old = "";
  if (oldSlug) {
    if (!entry(kind, oldSlug)) throw new UserError("The file was moved or deleted since you opened it. Copy your text before you leave this page.", 409, "gone");
    old = readSource(kind, oldSlug);
    if (old === null) throw new UserError("The file was moved or deleted since you opened it. Copy your text before you leave this page.", 409, "gone");
    if (sha(old) !== input.hash && input.overwrite !== true) throw new UserError("This file was changed somewhere else since you opened it.", 409, "changed");
  }
  checkFree(slug, oldSlug && kind, oldSlug);
  const wasLive = oldSlug && entry(kind, oldSlug).live;
  // A post is in the folder of its date. A draft without one stays in the month it was begun.
  const oldPath = oldSlug ? pathOf(kind, oldSlug) : "", began = oldPath.split("/").length > 2 && dirname(oldPath);
  const path = `${kind === "page" ? (oldPath ? dirname(oldPath) : kinds.page) : date ? `${kinds.post}/${monthOf(date)}` : began || `${kinds.post}/${monthOf(Date.now())}`}/${slug}.md`;
  if (path.toLowerCase() !== oldPath.toLowerCase() && existsSync(full(path))) throw new UserError(`There is already a file at ${path}. Rename or remove that one first.`, 409);

  let base = old || (copyOf && readSource(kind, copyOf)) || "";
  try { parse(base); } catch { base = ""; } // the top of the file is broken: write a clean one, the old text stays in the history
  const source = compose(base, {
    title, date, more, noHtml: input.noHtml, tags: [...new Set(tags)], image, imageAlt: text("imageAlt"),
    description: text("description").replace(/\s+/g, " "), draft: input.draft === true, body: typeof input.body === "string" ? input.body : "",
  });

  transaction(() => {
    if (old) keepVersion(kind, oldSlug, old);
    if (oldSlug && slug !== oldSlug) {
      moveTalk(oldSlug, slug);
      run("DELETE FROM versions WHERE kind = ? AND slug = ?", kind, slug);
      run("UPDATE versions SET slug = ? WHERE kind = ? AND slug = ?", slug, kind, oldSlug);
      if (wasLive) {
        run("INSERT INTO views SELECT day, ?, n FROM views WHERE slug = ? ON CONFLICT DO UPDATE SET n = n + excluded.n", slug, oldSlug);
        run("DELETE FROM views WHERE slug = ?", oldSlug);
        run("UPDATE redirects SET to_slug = ? WHERE to_slug = ?", slug, oldSlug);
        run("INSERT INTO redirects VALUES (?, ?) ON CONFLICT (from_slug) DO UPDATE SET to_slug = excluded.to_slug", oldSlug, slug);
      }
    }
    run("DELETE FROM redirects WHERE from_slug = ?", slug);
    keepVersion(kind, slug, source, input.auto === true);
    if (oldPath && path !== oldPath) { mkdirSync(dirname(full(path)), { recursive: true }); renameSync(full(oldPath), full(path)); }
    writeFile(full(path), source);
  });
  if (oldPath) dropEmpty(oldPath);
  sync(true);
  return entry(kind, slug);
}

export const redirectFor = (slug) => get("SELECT to_slug FROM redirects WHERE from_slug = ?", slug)?.to_slug;
export const versions = (kind, slug) => all("SELECT id, saved_at, auto, length(source) AS size FROM versions WHERE kind = ? AND slug = ? ORDER BY id DESC", kind, slug);
export function version(id) {
  const row = get("SELECT * FROM versions WHERE id = ?", id);
  if (!row) throw new UserError("That version no longer exists.", 404);
  try {
    const e = parse(row.source, row.slug);
    return { ...e, date: Number.isNaN(e.date) ? null : e.date };
  } catch { return { body: row.source, broken: true }; }
}

// Saves an entry again with a few changes.
const again = (e, changes, options) => save(e.kind, { ...e, oldSlug: e.slug, date: e.dated ? new Date(e.date).toISOString() : "", ...changes }, options);

// One action for several posts or pages at once.
export function bulk(kind, slugs, action, value = "") {
  sync(true);
  const chosen = [...new Set(slugs)].map((s) => entry(kind, s)).filter(Boolean);
  if (!chosen.length) throw new UserError(`Choose at least one ${kind} first.`);
  if (action !== "trash" && chosen.some((e) => e.error)) throw new UserError("One of these has a mistake at the top of its file. Fix that first.");
  const tag = value.trim();
  if (action === "tag" && !slugify(tag)) throw new UserError("Type the tag to add.");
  const work = {
    publish: (e) => e.draft && again(e, { draft: false }),
    draft: (e) => !e.draft && again(e, { draft: true }),
    feature: (e) => again(e, { featured: true }),
    unfeature: (e) => again(e, { featured: false }),
    tag: (e) => again(e, { tags: e.tags.some((t) => slugify(t) === slugify(tag)) ? e.tags : [...e.tags, tag] }),
    duplicate: (e) => again(e, { oldSlug: "", slug: "", title: `${e.title} (copy)`, draft: true, date: "", featured: false }, { copyOf: e.slug }),
    trash: (e) => trashEntry(kind, e.slug),
  };
  if (!Object.hasOwn(work, action)) throw new UserError("Choose what to do first.");
  return chosen.map((e) => work[action](e)); // for the trash: what is needed to restore them
}

// Renames a tag in every post that has it. An empty new name removes it.
export function changeTag(oldName, newName) {
  newName = newName.trim();
  if (newName && !slugify(newName)) throw new UserError("A tag needs at least one letter or number.");
  sync(true);
  const old = slugify(oldName);
  const posts = entries("post").filter((p) => p.tags.some((t) => slugify(t) === old));
  if (posts.some((p) => p.error)) throw new UserError("One of these posts has a mistake at the top of its file. Fix that first.");
  for (const p of posts) {
    const tags = p.tags.map((t) => (slugify(t) === old ? newName : t)).filter(Boolean);
    again(p, { tags });
  }
  return posts.length;
}

// ---- Images and other files -----------------------------------------------

export const imageTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
export const videoTypes = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg" };
const isVideo = (name) => extname(name).toLowerCase() in videoTypes;
const isImage = (name) => extname(name).toLowerCase() in imageTypes;

// Turns /content/images/… or /content/files/… into a path, or null for anything outside those two folders.
export function mediaPath(url) {
  let path;
  try { path = decodeURIComponent(url); } catch { return null; }
  const found = path.match(/^\/content\/((?:images|files)\/.+)$/);
  if (!found || /[\\:\0]|\/\.|\/\//.test(found[1])) return null;
  const full = resolve(config.contentDir, found[1]);
  return full.startsWith(resolve(config.contentDir) + sep) ? full : null;
}

export const madeFolder = "app-icon"; // made by the blog itself: see src/icon.js
export function media() {
  const every = [...entries("post"), ...entries("page")];
  return ["images", "files"].flatMap((folder) =>
    readdirSync(join(config.contentDir, folder), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && !f.name.startsWith(".") && relative(join(config.contentDir, folder), f.parentPath) !== madeFolder)
      .map((f) => {
        const path = join(f.parentPath, f.name);
        const stat = statSync(path);
        const url = "/content/" + relative(config.contentDir, path).split(sep).map(encodeURIComponent).join("/");
        const uses = every.filter((e) => [url, decodeURIComponent(url)].some((u) => e.image === u || e.body.includes(u)));
        return { url, name: f.name, size: stat.size, at: stat.mtimeMs, image: isImage(f.name), video: isVideo(f.name), usedBy: uses.map((e) => e.title) };
      })).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

export function addMedia(name, bytes) {
  if (!bytes.length) throw new UserError("That file is empty.");
  bytes = withoutHiddenData(bytes);
  const ext = extname(name).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 20);
  let stem = slugify(basename(name, extname(name))) || "file";
  if (reserved.test(stem)) stem = `file-${stem}`;
  const now = new Date();
  const folder = join(config.contentDir, isImage(`x${ext}`) ? "images" : "files", String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"));
  mkdirSync(folder, { recursive: true });
  for (let n = 1; ; n++) {
    const path = join(folder, `${stem}${n > 1 ? `-${n}` : ""}${ext}`);
    try { writeFileSync(path, bytes, { flag: "wx" }); } catch (e) { if (e.code === "EEXIST") continue; throw e; }
    return { url: "/content/" + relative(config.contentDir, path).split(sep).map(encodeURIComponent).join("/"), name: basename(path), image: isImage(path), video: isVideo(path) };
  }
}

// ---- Trash ----------------------------------------------------------------

function toTrash(path, title) {
  if (!existsSync(path)) throw new UserError("That file no longer exists.", 404);
  const rel = relative(config.contentDir, path);
  const stored = `${Date.now()}-${basename(path)}`;
  renameSync(path, join(config.contentDir, ".trash", stored));
  return addToTrash(title, rel.split(sep).join("/"), stored);
}
const addToTrash = (title, path, stored) => run("INSERT INTO trash (title, path, stored, deleted_at) VALUES (?, ?, ?, ?)", title, path, stored, Date.now()).lastInsertRowid;

export function trashEntry(kind, slug) {
  sync(true);
  const e = Object.hasOwn(kinds, kind) && entry(kind, slug);
  if (!e) throw new UserError("That no longer exists.", 404);
  const id = toTrash(full(e.path), e.title);
  if (kind === "post") moveTalk(slug, `/trash/${id}`); // its comments and likes wait there with it
  dropEmpty(e.path);
  sync(true);
  return id;
}
export function trashMedia(url) {
  const path = mediaPath(url);
  if (!path) throw new UserError("Unknown file.", 404);
  return toTrash(path, basename(path));
}
// A tag has no file. What is kept is where it was: which posts, and at which place among their tags.
export function trashTag({ slug, name }, info) {
  sync(true);
  const posts = entries("post").map((p) => [p.slug, p.tags.findIndex((t) => slugify(t) === slug)]).filter(([, at]) => at >= 0);
  changeTag(slug, "");
  return addToTrash(name, `tag/${slug}`, JSON.stringify({ slug, name, info, posts }));
}
function restoreTag(t) {
  const { slug, name, posts } = JSON.parse(t.stored);
  const back = posts.map(([p, at]) => [entry("post", p), at]).filter(([p]) => p && !p.tags.some((x) => slugify(x) === slug));
  if (back.some(([p]) => p.error)) throw new UserError("One of these posts has a mistake at the top of its file. Fix that first.");
  for (const [p, at] of back) again(p, { tags: p.tags.toSpliced(at, 0, name) });
}
export const trash = () => all("SELECT * FROM trash ORDER BY id DESC").map((t) => ({ ...t, tag: t.path.startsWith("tag/") ? JSON.parse(t.stored) : null }));
export function restore(id) {
  const t = get("SELECT * FROM trash WHERE id = ?", id);
  if (!t) throw new UserError("That is no longer in the trash.", 404);
  if (t.path.startsWith("tag/")) {
    sync(true);
    restoreTag(t);
    run("DELETE FROM trash WHERE id = ?", id);
    return JSON.parse(t.stored);
  }
  const path = full(t.path);
  sync(true);
  if (/^(posts|pages)\/.+\.md$/.test(t.path)) checkFree(basename(t.path, ".md"));
  if (existsSync(path)) throw new UserError("Another file has taken its place. Rename that one first.", 409);
  mkdirSync(dirname(path), { recursive: true });
  renameSync(join(config.contentDir, ".trash", t.stored), path);
  run("DELETE FROM trash WHERE id = ?", id);
  if (t.path.startsWith("posts/")) moveTalk(`/trash/${id}`, basename(t.path, ".md"));
  tidy();
}
export function deleteForever(id) {
  const t = get("SELECT * FROM trash WHERE id = ?", id);
  if (!t) return;
  if (!t.path.startsWith("tag/")) rmSync(join(config.contentDir, ".trash", t.stored), { force: true });
  run("DELETE FROM trash WHERE id = ?", id);
  removeTalk(`/trash/${id}`);
  const found = t.path.match(/^(posts|pages)\/(?:.*\/)?([^/]+)\.md$/);
  if (found) run("DELETE FROM versions WHERE kind = ? AND slug = ? AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.kind = versions.kind AND e.slug = versions.slug)", found[1].slice(0, -1), found[2]);
}
