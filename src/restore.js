// Makes the backup files, and brings a blog back from one. The blog of this moment is saved to a backup of its own first.
import { closeSync, createWriteStream, existsSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, relative, sep } from "node:path";
import { finished } from "node:stream/promises";
import { crc32, inflateRawSync } from "node:zlib";
import { readTalk, replaceTalk, talkForBackup } from "./comments.js";
import { config } from "./config.js";
import { entries, tidy } from "./content.js";
import { UserError } from "./errors.js";
import { checkSettings, defaults, getSettings, saveSettings } from "./settings.js";
import { zip } from "./zip.js";

const folders = ["posts", "pages", "images", "files"];
export const backups = join(config.dataDir, "backups"); // made before each restore, and by the schedule in src/backup.js
const uploads = join(config.dataDir, "restore"); // sent here, waiting for a yes
const keptBackups = 5;
const largestFile = Math.max(config.maxUploadBytes, 100 * 1024 * 1024), largestTotal = 20 * 1024 ** 3;
const rest = () => new Promise((ok) => setImmediate(ok)); // lets visitors in between two files
const notOurs = () => new UserError("This isn't a backup of Inkstead. Choose the .zip file that Download backup made.");
const damaged = () => new UserError("This backup file is damaged or not complete, so nothing was changed.");

// ---- Making a backup ------------------------------------------------------

// Not a file of its own on the disk. It is below "content" because versions before 0.8.0 leave out unknown folders there.
const talkName = "content/comments/comments.json";
export function* backupFiles() {
  yield { name: "settings.json", read: () => Buffer.from(JSON.stringify(getSettings(), null, 2)) };
  yield { name: talkName, read: () => Buffer.from(JSON.stringify(talkForBackup())) };
  for (const f of readdirSync(config.contentDir, { recursive: true, withFileTypes: true })) {
    const path = join(f.parentPath, f.name);
    const name = relative(config.contentDir, path).split(sep).join("/");
    if (!f.isFile() || /(^|\/)\./.test(name) || name === "comments/comments.json") continue; // the trash, and files such as .DS_Store
    let at;
    try { at = statSync(path).mtime; } catch { continue; }
    yield { name: `content/${name}`, read: () => readFileSync(path), at };
  }
}

// ---- Reading one ----------------------------------------------------------

// Windows has names and endings it can't store; a name such as "../x" would leave the folder.
const goodName = (part) => !/[<>:"|?*\\\x00-\x1f]|[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part);

function openBackup(path) {
  const fd = openSync(path, "r"), size = fstatSync(fd).size;
  const bytes = (at, length) => {
    if (at < 0 || length < 0 || at + length > size) throw damaged();
    const b = Buffer.alloc(length);
    for (let n = 0; n < length;) { const got = readSync(fd, b, n, length - n, at + n); if (!got) throw damaged(); n += got; }
    return b;
  };
  try {
    const tail = bytes(Math.max(0, size - 65_557), Math.min(size, 65_557)), end = tail.lastIndexOf("PK\x05\x06", undefined, "latin1");
    if (end < 0 || end + 22 > tail.length) throw size > 1 && bytes(0, 2).toString("latin1") === "PK" ? damaged() : notOurs(); // a .zip that stops half-way, or something else
    const count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
    if (count === 0xffff || start === 0xffffffff) throw new UserError("This backup is too large to restore here.");
    const list = bytes(start, length), files = [], seen = new Set();
    let at = 0, total = 0;
    for (let i = 0; i < count; i++) {
      if (at + 46 > list.length || list.readUInt32LE(at) !== 0x02014b50) throw damaged();
      const [flags, method, time, date] = [8, 10, 12, 14].map((o) => list.readUInt16LE(at + o));
      const [crc, packed, raw] = [16, 20, 24].map((o) => list.readUInt32LE(at + o)), offset = list.readUInt32LE(at + 42);
      const [n, extra, note] = [28, 30, 32].map((o) => list.readUInt16LE(at + o));
      const name = list.toString("utf8", at + 46, at + 46 + n);
      at += 46 + n + extra + note;
      if (name.endsWith("/")) continue; // a folder, written by other programs
      if (flags & 1 || (method !== 0 && method !== 8) || raw > largestFile || (total += raw) > largestTotal) throw notOurs();
      const parts = name.split("/"), key = process.platform === "linux" ? name : name.toLowerCase();
      if (name !== "settings.json" && name !== talkName) {
        if (parts[0] !== "content" || parts.length < 2 || /\\|\0/.test(name) || parts.some((p) => !p || p === "." || p === "..")) throw notOurs();
        if (parts.some((p) => p.startsWith(".")) || parts.length < 3) continue;
        if (!folders.includes(parts[1])) continue; // put in the content folder by hand; the blog doesn't use it
        if (["posts", "pages"].includes(parts[1]) && !name.endsWith(".md")) continue;
        if (!parts.every(goodName)) throw new UserError(`The backup holds a file with a name that can't be used on every computer: ${name}. Nothing was changed.`);
      }
      if (seen.has(key)) throw notOurs();
      seen.add(key);
      const when = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
      files.push({ name, at: when, read() {
        const head = bytes(offset, 30);
        if (head.readUInt32LE(0) !== 0x04034b50) throw damaged();
        const body = bytes(offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
        let out;
        try { out = method ? inflateRawSync(body, { maxOutputLength: raw || 1 }) : body; } catch { throw damaged(); }
        if (out.length !== raw || crc32(out) !== crc) throw damaged();
        return out;
      } });
    }
    const first = files.find((f) => f.name === "settings.json");
    if (!first) throw notOurs();
    let settings;
    try { settings = JSON.parse(first.read().toString("utf8")); } catch (e) { throw e instanceof UserError ? e : damaged(); }
    if (!settings || typeof settings.title !== "string") throw notOurs();
    // Whether two-step sign-in is required belongs to the sign-in, which a backup doesn't hold.
    settings = Object.fromEntries(Object.entries(settings).filter(([k, v]) => k in defaults && k !== "requireMfa" && typeof v === "string"));
    checkSettings(settings);
    // A backup from before 0.8.0 has no comments. Those of now stay then.
    const talkFile = files.find((f) => f.name === talkName), talk = talkFile && readTalk(talkFile.read().toString("utf8"));
    if (talkFile && !talk) throw damaged();
    return { settings, talk, files: files.filter((f) => f !== first && f !== talkFile), at: first.at, close: () => closeSync(fd) };
  } catch (e) { closeSync(fd); throw e; }
}

const countOf = (names) => { const n = (f) => names.filter((x) => x.startsWith(`content/${f}/`)).length; return { posts: n("posts"), pages: n("pages"), media: n("images") + n("files") }; };
function about(path) {
  const b = openBackup(path);
  try { return { title: b.settings.title, at: new Intl.DateTimeFormat("en-GB", { timeZone: getSettings().timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(b.at), ...countOf(b.files.map((f) => f.name)) }; } finally { b.close(); }
}

// ---- Before the yes -------------------------------------------------------

// Takes the file as it comes in, straight to the disk, and tells what is in it.
export async function receive(req) {
  mkdirSync(uploads, { recursive: true });
  for (const f of readdirSync(uploads)) if (Date.now() - statSync(join(uploads, f)).mtimeMs > 3_600_000) rmSync(join(uploads, f), { recursive: true, force: true });
  const id = randomBytes(12).toString("hex"), path = join(uploads, `${id}.zip`), out = createWriteStream(path);
  try {
    let size = 0;
    for await (const part of req) {
      if ((size += part.length) > 4 * 1024 ** 3) throw new UserError("This file is too large to be a backup made here.", 413);
      if (!out.write(part)) await new Promise((ok, fail) => { out.once("drain", ok); out.once("error", fail); });
    }
    out.end();
    await finished(out);
    return { id, ...about(path), now: countNow() };
  } catch (e) {
    out.destroy();
    await finished(out).catch(() => {});
    rmSync(path, { force: true });
    throw e;
  }
}
export const countNow = () => ({ posts: entries("post").length, pages: entries("page").length });
export const forget = (id) => { if (/^[0-9a-f]{24}$/.test(id)) rmSync(join(uploads, `${id}.zip`), { force: true }); };

// "before-restore": made before a restore. "auto": made by the schedule.
const savedName = /^inkstead-(before-restore|auto)-[\d-]+\.zip$/;
export function savedBackups(kind = "before-restore") {
  let names;
  try { names = readdirSync(backups); } catch { return []; } // none made yet, or the settings page says what is wrong
  return names.filter((n) => n.match(savedName)?.[1] === kind).sort().reverse().map((name) => { const s = statSync(join(backups, name)); return { name, size: s.size, at: s.mtimeMs }; });
}
export function savedBackup(name) {
  const path = join(backups, name);
  if (!savedName.test(name) || !existsSync(path)) throw new UserError("That backup no longer exists.", 404);
  return path;
}

// ---- The restore ----------------------------------------------------------

export const fingerprint = () => JSON.stringify([getSettings(), talkForBackup(), ...folders.flatMap((f) => readdirSync(join(config.contentDir, f), { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => { const p = join(x.parentPath, x.name), s = statSync(p); return [p, s.size, s.mtimeMs]; }))]);

export async function saveCurrent(kind = "before-restore") {
  mkdirSync(backups, { recursive: true });
  const stamp = new Date().toISOString().replace(/[T:.]/g, "-").replace("Z", ""), path = join(backups, `inkstead-${kind}-${stamp}.zip`);
  const list = [...backupFiles()], out = createWriteStream(`${path}.part`);
  try {
    const done = finished(out);
    done.catch(() => {});
    await zip(list, out);
    await done;
    // Read back before it counts: a backup that can't be used is no backup.
    const b = openBackup(`${path}.part`);
    try {
      const there = new Set(b.files.map((f) => f.name));
      for (const f of b.files) { f.read(); await rest(); }
      for (const { name } of list) if (/^content\/(?:(?:posts|pages)\/.+\.md|(?:images|files)\/.+)$/.test(name) && !there.has(name)) throw new UserError(`Something in the blog was deleted while the backup was made${kind === "auto" ? "." : ", so nothing was restored. Try again."}`, 409);
    } finally { b.close(); }
    renameSync(`${path}.part`, path);
  } catch (e) { out.destroy(); rmSync(`${path}.part`, { force: true }); throw e; }
  return path;
}

// Windows refuses to move a folder while one of its files is being sent to a visitor. That passes quickly.
function move(from, to) {
  for (let n = 0; ; n++) {
    try { return renameSync(from, to); } catch (e) {
      if (n >= 20 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

let busy = false, making;
// A restore waits for a backup that is being made, and no backup is begun during a restore.
export const isBusy = () => busy;
export const whileMaking = (work) => (making = work);
export async function restoreBlog(path) {
  if (busy) throw new UserError("A restore is already running.", 409);
  busy = true;
  const mark = randomBytes(6).toString("hex"), fresh = join(config.contentDir, `.new-${mark}`), old = join(config.contentDir, `.old-${mark}`);
  let backup;
  try {
    await making?.catch(() => {});
    backup = openBackup(path);
    // 1. Unpack everything beside the blog. A damaged file is found here, while nothing has changed yet.
    for (const f of folders) mkdirSync(join(fresh, f), { recursive: true });
    for (const f of backup.files) {
      const to = join(fresh, ...f.name.split("/").slice(1));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, f.read());
      if (!Number.isNaN(f.at.getTime())) utimesSync(to, f.at, f.at);
      await rest();
    }
    // 2. Save the blog of now. If someone changed it meanwhile, save it again.
    let saved;
    for (let n = 0; ; n++) {
      const before = fingerprint();
      saved = await saveCurrent();
      if (before === fingerprint()) break;
      rmSync(saved, { force: true });
      if (n === 2) throw new UserError("The blog keeps changing at the moment, so nothing was restored. Try again when nobody is writing.", 409);
    }
    // 3. Change places, without a pause in which a visitor could see half of it.
    mkdirSync(old);
    const moved = [];
    try {
      for (const f of folders) {
        move(join(config.contentDir, f), join(old, f)); moved.push([join(old, f), join(config.contentDir, f)]);
        move(join(fresh, f), join(config.contentDir, f)); moved.push([join(config.contentDir, f), join(fresh, f)]);
      }
      saveSettings(backup.settings);
      if (backup.talk) replaceTalk(backup.talk);
    } catch (e) {
      for (const [from, to] of moved.reverse()) move(from, to);
      throw e;
    }
    tidy(); // a backup from before 0.4.4 has all posts in one folder
    for (const b of savedBackups().slice(keptBackups)) rmSync(join(backups, b.name), { force: true });
    return saved;
  } finally {
    backup?.close();
    for (const f of [fresh, old]) try { rmSync(f, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { console.error(`Left over after a restore, safe to delete: ${f}`, e.message); }
    busy = false;
  }
}
export const restoreUpload = async (id) => {
  const path = join(uploads, `${id}.zip`);
  if (!existsSync(path)) throw new UserError("That file is no longer here. Choose it again.", 404);
  await restoreBlog(path);
  forget(id);
};
