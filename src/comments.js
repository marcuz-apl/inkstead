// Likes and comments of guests, without accounts. A comment is only shown after the owner has approved it.
// No address of a visitor is written down: the limits below are kept in memory only.
import { createHash } from "node:crypto";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";
import { getSettings } from "./settings.js";

const hour = 3_600_000, longestName = 60, longestText = 3000, mostWaiting = 500;
export const talkVersion = { n: 0 }; // for the finished pages that are kept in src/public.js
const changed = (result) => { talkVersion.n++; return result; };

// ---- Limits for each visitor ----------------------------------------------

const seen = new Map();
function limit(what, client, most, time, now = Date.now()) {
  if (seen.size > 5000) for (const [k, times] of seen) if (now - times.at(-1) > 24 * hour) seen.delete(k);
  if (seen.size > 20_000) seen.clear();
  const key = `${what} ${client}`, times = (seen.get(key) || []).filter((t) => now - t < time);
  if (times.length >= most) return false;
  seen.set(key, [...times, now]);
  return true;
}

// ---- What a post shows ----------------------------------------------------

export const commentsOpen = (e) => e.kind === "post" && e.live && getSettings().comments !== "no" && !e.commentsOff;
export const likesOpen = (e) => e.kind === "post" && e.live && getSettings().likes !== "no";
export const likesOf = (slug) => get("SELECT count(*) AS n FROM likes WHERE slug = ?", slug).n;
export const commentsOf = (slug) => {
  const shown = all("SELECT id, parent, name, text, at, owner FROM comments WHERE slug = ? AND state = 'shown' ORDER BY at, id", slug);
  return shown.filter((c) => !c.parent).map((c) => ({ ...c, replies: shown.filter((r) => r.parent === c.id) }));
};
export function talkOf(e) {
  const comments = commentsOpen(e) && commentsOf(e.slug);
  return { likes: likesOpen(e) && { n: likesOf(e.slug) }, comments, commentCount: comments ? comments.reduce((n, c) => n + 1 + c.replies.length, 0) : 0 };
}

// ---- From guests ----------------------------------------------------------

// The browser makes a random mark for itself, so the same one can't like twice and can take its like back.
export function like(e, { mark, on }, client) {
  if (!likesOpen(e)) throw new UserError("Likes are off.", 404);
  if (typeof mark !== "string" || !/^[\w-]{16,64}$/.test(mark)) throw new UserError("The request wasn't understood.");
  const who = createHash("sha256").update(mark).digest("base64url");
  if (on === false) run("DELETE FROM likes WHERE slug = ? AND who = ?", e.slug, who);
  else if (!get("SELECT 1 FROM likes WHERE slug = ? AND who = ?", e.slug, who)) {
    // A few people can share one connection. More than that is somebody clicking for others.
    if (!limit("like", client, 60, hour) || !limit(`like ${e.slug}`, client, 10, 24 * hour)) throw new UserError("There were many likes from one place. Try again later.", 429);
    run("INSERT INTO likes (slug, who, at) VALUES (?, ?, ?)", e.slug, who, Date.now());
  }
  return changed({ n: likesOf(e.slug) });
}

// Without signs that nobody can see, or that turn the direction of the text around
const clean = (v) => (typeof v === "string" ? v : "").normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ").trim();
export function addComment(e, form, client) {
  if (!commentsOpen(e)) throw new UserError("Comments are off for this post.", 404);
  const name = clean(form.name).replace(/\s+/g, " "), text = clean(form.text).replace(/\n{3,}/g, "\n\n");
  if (form.website) return; // people don't see this field, so only a program fills it in. It is told that all went well
  if (!name) throw new UserError("Please write your name.");
  if (name.length > longestName) throw new UserError(`The name can have at most ${longestName} letters.`);
  if (!text) throw new UserError("Please write a comment.");
  if (text.length > longestText) throw new UserError(`A comment can have at most ${longestText} letters. This one has ${text.length}.`);
  if ((text.match(/https?:\/\/|www\./gi) || []).length > 2 || /https?:|www\./i.test(name)) throw new UserError("A comment can have at most two links, and a name none.");
  if (get("SELECT 1 FROM comments WHERE slug = ? AND name = ? AND text = ?", e.slug, name, text)) return; // sent twice
  if (get("SELECT count(*) AS n FROM comments WHERE state = 'waiting'").n >= mostWaiting) throw new UserError("Too many comments are waiting at the moment. Please try again another day.", 503);
  if (!limit("comment", client, 3, hour / 6) || !limit("comments", client, 15, 24 * hour)) throw new UserError("You have sent several comments already. Please wait a while before the next one.", 429);
  run("INSERT INTO comments (slug, parent, name, text, at, owner, state) VALUES (?, 0, ?, ?, ?, 0, 'waiting')", e.slug, name, text, Date.now());
}

// ---- For the panel --------------------------------------------------------

export const waitingComments = () => get("SELECT count(*) AS n FROM comments WHERE state = 'waiting' AND slug NOT LIKE '/%'").n;
// Those of posts in the trash wait there with them.
export const listComments = (state, most = 200) => all("SELECT * FROM comments WHERE state = ? AND owner = 0 AND slug NOT LIKE '/%' ORDER BY id DESC LIMIT ?", state, most)
  .map((c) => ({ ...c, replies: all("SELECT * FROM comments WHERE parent = ? ORDER BY at, id", c.id) }));
export const countComments = () => ({ waiting: waitingComments(), shown: get("SELECT count(*) AS n FROM comments WHERE state = 'shown' AND owner = 0 AND slug NOT LIKE '/%'").n });

const one = (id) => { const c = get("SELECT * FROM comments WHERE id = ?", id); if (!c) throw new UserError("That comment no longer exists.", 404); return c; };
export function approve(id) { one(id); changed(run("UPDATE comments SET state = 'shown' WHERE id = ?", id)); }
export function hide(id) { one(id); changed(run("UPDATE comments SET state = 'waiting' WHERE id = ? AND owner = 0", id)); }
export function removeComment(id) { one(id); changed(run("DELETE FROM comments WHERE id = ? OR parent = ?", id, id)); }
export const removeWaiting = (upTo) => changed(run("DELETE FROM comments WHERE state = 'waiting' AND id <= ? AND slug NOT LIKE '/%'", upTo));
// An answer also shows the comment it belongs to. The name is the author's of the moment, so it isn't kept.
export function reply(id, input) {
  const c = one(id), text = clean(input).replace(/\n{3,}/g, "\n\n");
  if (c.parent) throw new UserError("Answer the comment itself.");
  if (!text) throw new UserError("Write your answer first.");
  if (text.length > longestText) throw new UserError(`An answer can have at most ${longestText} letters.`);
  transaction(() => {
    run("INSERT INTO comments (slug, parent, name, text, at, owner, state) VALUES (?, ?, '', ?, ?, 1, 'shown')", c.slug, id, text, Date.now());
    run("UPDATE comments SET state = 'shown' WHERE id = ?", id);
  });
  changed();
}

// ---- Together with their post ---------------------------------------------

// A post gets another address, or goes to the trash ("/trash/<id>") and comes back.
export function moveTalk(from, to) {
  if (from === to) return;
  run("DELETE FROM comments WHERE slug = ?", to);
  run("DELETE FROM likes WHERE slug = ?", to);
  run("UPDATE comments SET slug = ? WHERE slug = ?", to, from);
  run("UPDATE likes SET slug = ? WHERE slug = ?", to, from);
  talkVersion.n++;
}
export function removeTalk(slug) { run("DELETE FROM comments WHERE slug = ?", slug); run("DELETE FROM likes WHERE slug = ?", slug); talkVersion.n++; }

// ---- In a backup ----------------------------------------------------------

export const talkForBackup = () => ({
  comments: all("SELECT id, slug, parent, name, text, at, owner, state FROM comments WHERE slug NOT LIKE '/%' ORDER BY id"),
  likes: all("SELECT slug, who, at FROM likes WHERE slug NOT LIKE '/%' ORDER BY slug, who") });

// Everything is looked at before anything is replaced. null: it isn't a list that this blog made.
export function readTalk(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  const str = (v, most) => typeof v === "string" && v.length <= most, num = (v) => Number.isSafeInteger(v) && v >= 0, slug = (v) => str(v, 300) && !v.startsWith("/");
  const okComment = (c) => c && num(c.id) && c.id > 0 && slug(c.slug) && num(c.parent) && str(c.name, 200) && str(c.text, 10_000) && num(c.at) && [0, 1].includes(c.owner) && ["waiting", "shown"].includes(c.state);
  const okLike = (l) => l && slug(l.slug) && str(l.who, 100) && num(l.at);
  if (!Array.isArray(value?.comments) || !Array.isArray(value.likes) || !value.comments.every(okComment) || !value.likes.every(okLike)) return null;
  return value;
}
export function replaceTalk({ comments, likes }) {
  transaction(() => {
    run("DELETE FROM comments WHERE slug NOT LIKE '/%'");
    run("DELETE FROM likes WHERE slug NOT LIKE '/%'");
    // New numbers, because comments of a post in the trash may have the old ones
    const ids = new Map();
    for (const c of comments.toSorted((a, b) => a.parent - b.parent || a.id - b.id)) {
      if (c.parent && !ids.has(c.parent)) continue;
      ids.set(c.id, run("INSERT INTO comments (slug, parent, name, text, at, owner, state) VALUES (?, ?, ?, ?, ?, ?, ?)", c.slug, c.parent ? ids.get(c.parent) : 0, c.name, c.text, c.at, c.owner, c.state).lastInsertRowid);
    }
    for (const l of likes) run("INSERT OR IGNORE INTO likes (slug, who, at) VALUES (?, ?, ?)", l.slug, l.who, l.at);
  });
  talkVersion.n++;
}
