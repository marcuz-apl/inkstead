// Email posting: reads the emails that came in for the blog, and turns those of the owner into drafts. They come from
// Resend, set up in the file .env, or else from a mailbox, set up in the panel.
// Both are only read. Nothing there is changed, and the blog never sends an email.
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { ImapFlow } from "imapflow";
import { addressParser } from "postal-mime";
import { env } from "./config.js";
import * as content from "./content.js";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";
import { checkSender, checkerFor, nameIn, readAttachments, replacePictures } from "./mail-check.js";
import { oneEmail, original, received, tryKey } from "./resend.js";

const every = 5 * 60_000, day = 86_400_000, largest = 25 * 1024 * 1024, atOnce = 100, perDay = 20, keptRejected = 50;

// These are in a table of their own, not among the settings, so they are never part of a backup or sent to the browser.
const blank = { on: "", host: "", port: "993", user: "", password: "", sender: "", secret: "", checker: "", publish: "", place: "", next: "", resendSince: "", resendSeen: "", via: "", checkedAt: "", problem: "", stopped: "" };
const read = () => ({ ...blank, ...Object.fromEntries(all("SELECT key, value FROM mail").map((r) => [r.key, r.value])) });
const write = (values) => transaction(() => { for (const [k, v] of Object.entries(values)) run("INSERT INTO mail VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", k, String(v)); });
const tellable = ({ password, secret, place, next, resendSince, resendSeen, ...rest }) => ({ ...rest, hasPassword: !!password, hasSecret: !!secret, knownChecker: checkerFor(rest.host) });

// With a key in .env, everything but "Publish at once" comes from there, and the mailbox in the panel isn't used.
function viaResend() {
  const get = (name) => env(name).trim(), key = get("RESEND_API_KEY");
  if (!key) return null;
  const r = { key, address: get("RESEND_ADDRESS").toLowerCase(), sender: get("POST_SENDER").toLowerCase(), secret: get("POST_SECRET"), wrong: [] };
  if (!/^[\x21-\x7e]+$/.test(key)) r.wrong.push("RESEND_API_KEY holds a space or a sign that no key has.");
  if (r.address && !isAddress(r.address)) r.wrong.push("RESEND_ADDRESS must be a whole address, such as post@example.resend.app.");
  if (!r.sender) r.wrong.push("POST_SENDER is empty. It is the address you send from.");
  else if (!isAddress(r.sender)) r.wrong.push("POST_SENDER must be one whole address, such as you@example.org.");
  if (!r.secret) r.wrong.push("POST_SECRET is empty. It is the secret word for the subject.");
  else if (!isSecret(r.secret)) r.wrong.push("POST_SECRET needs at least 10 characters and no spaces.");
  return r;
}

// For the settings page: everything but the key, the password and the secret word.
function state() {
  const s = tellable(read()), r = viaResend(), via = r ? "resend" : "";
  if (s.via !== via) Object.assign(s, { checkedAt: "", problem: "", stopped: "" }); // that was about the other way
  return r ? { ...s, on: r.wrong.length ? "" : "yes", sender: r.sender, resend: { address: r.address, wrong: r.wrong, hasSecret: !!r.secret } } : s;
}
export const mailState = () => ({ ...state(), log: all("SELECT * FROM mail_log ORDER BY id DESC LIMIT 20").map((r) => ({ ...r, there: !!r.slug && !!content.entry("post", r.slug) })) });

// ---- Settings -------------------------------------------------------------

const isSecret = (v) => v.length >= 10 && !/\s/.test(v);
const isAddress = (v) => /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/.test(v);
function checked(form, needAll) {
  const old = read(), text = (k) => (typeof form[k] === "string" ? form[k].trim() : old[k]);
  const s = { host: text("host").toLowerCase(), port: text("port") || "993", user: text("user"), sender: text("sender").toLowerCase(), checker: text("checker").toLowerCase(), password: form.password || "", secret: (form.secret || "").trim() };
  if (s.host && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(s.host)) throw new UserError("The mail server must be a name such as imap.gmail.com.");
  if (!/^\d{1,5}$/.test(s.port) || Number(s.port) < 1 || Number(s.port) > 65535) throw new UserError("The port must be a number. It is nearly always 993.");
  // A saved password belongs to one mailbox. It must not go to another server because someone changed the name of it.
  const moved = s.host !== old.host || s.port !== old.port || s.user !== old.user;
  if (!s.password) {
    if (moved && old.password && needAll) throw new UserError("You changed the mailbox, so enter its password again.");
    s.password = moved ? "" : old.password;
  }
  s.secret ||= old.secret;
  if (needAll && !(s.host && s.user && s.password)) throw new UserError("Fill in the mail server, the user name and the password first.");
  return { s, old, moved };
}

export function saveMail(form) {
  const publish = form.publish === "yes" ? "yes" : "";
  if (viaResend()) return write({ publish });
  const on = form.on === "yes" ? "yes" : "", { s, old, moved } = checked(form, on === "yes");
  if (s.sender && !isAddress(s.sender)) throw new UserError("Your own address must be complete, such as you@example.org.");
  if (s.checker && !/^[a-z0-9.-]+$/.test(s.checker)) throw new UserError("The name of your mail server can only hold letters, numbers, points and hyphens.");
  if (form.secret?.trim() && !isSecret(s.secret)) throw new UserError("The secret word needs at least 10 characters and no spaces.");
  if (on && !s.sender) throw new UserError("Enter the address you will send from.");
  if (on && !s.secret) throw new UserError("Choose a secret word first.");
  // Emails from before it was switched on are not for the blog.
  const fresh = moved || !old.on;
  write({ ...s, on, publish, problem: "", stopped: "", ...(fresh && { place: "", next: "" }) });
}

// ---- The connection -------------------------------------------------------

// Always encrypted from the first byte, and only with a server that can prove its name. The library writes no log,
// since a log could hold the password.
const connection = (s) => {
  const client = new ImapFlow({ host: s.host, port: Number(s.port), secure: true, auth: { user: s.user, pass: s.password }, logger: false, disableAutoIdle: true, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 60_000, tls: { minVersion: "TLSv1.2", rejectUnauthorized: true } });
  client.on("error", () => {}); // the waiting command fails too, and that one is reported
  return client;
};
function explain(e, host) {
  if (e instanceof UserError) return e.message;
  if (host === "Resend") return `Resend didn't answer, or this computer is offline${/^[A-Z_]{3,40}$/.test(e.cause?.code || "") ? ` (${e.cause.code})` : ""}.`;
  if (e.authenticationFailed) return "The mail server refused the user name or password. Gmail and many others need an app password here, not your normal one.";
  if (["ENOTFOUND", "EAI_AGAIN"].includes(e.code)) return `There is no mail server called ${host}, or this computer is offline.`;
  if (/CERT|SELF_SIGNED|ISSUER|ALTNAME|SIGNATURE/.test(e.code || "")) return `${host} could not prove that it is the right server, so nothing was sent to it.`;
  if (/SSL|TLS|EPROTO/.test(e.code || "")) return "The mail server didn't offer an encrypted connection on this port. Use port 993.";
  return `The mail server at ${host} didn't answer${/^[A-Z_]{3,40}$/.test(e.code || "") ? ` (${e.code})` : ""}.`;
}
async function withInbox(s, work) {
  const client = connection(s);
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try { return await work(client); } finally { lock.release(); }
  } finally { try { await client.logout(); } catch { client.close(); } }
}

export async function testMail(form) {
  const r = viaResend();
  if (r) {
    if (r.wrong.length) throw new UserError(r.wrong.join(" "));
    try { await tryKey(r.key); } catch (e) { throw new UserError(explain(e, "Resend")); }
    return { message: "Connected. Resend accepted the key, and the blog can read the emails that came in." };
  }
  const { s } = checked(form, true);
  try {
    const count = await withInbox(s, (c) => c.mailbox.exists);
    return { message: `Connected. The connection is encrypted, and the inbox holds ${count} email${count === 1 ? "" : "s"}.` };
  } catch (e) { throw new UserError(explain(e, s.host)); }
}

// ---- Emails ---------------------------------------------------------------

const note = (r) => {
  const { lastInsertRowid } = run("INSERT INTO mail_log (at, sender, subject, state, reason, slug, key) VALUES (?, ?, ?, ?, ?, ?, ?)", Date.now(), r.sender || "", r.subject || "", r.state, r.reason || "", r.slug || "", r.key || "");
  run("DELETE FROM mail_log WHERE state = 'rejected' AND id NOT IN (SELECT id FROM mail_log WHERE state = 'rejected' ORDER BY id DESC LIMIT ?)", keptRejected);
  return lastInsertRowid;
};

function makePost({ subject }, { name, text, pictures, ignored }, publish) {
  const top = content.readMarkdown(text), notes = [], added = [];
  if (top.error) return { reason: `The lines between --- at the top of the file couldn't be read: ${top.error}.` };
  const { found } = top, uploaded = new Map();
  const place = (key) => {
    if (!uploaded.has(key) && pictures.has(key)) { const p = pictures.get(key), m = content.addMedia(p.name, p.bytes); added.push(m.url); uploaded.set(key, m.url); }
    return uploaded.get(key) || "";
  };
  try {
    const { text: body, missing } = replacePictures(top.body, place);
    let image = found.image || "";
    if (nameIn(image)) { const to = place(nameIn(image)); if (!to) missing.push(nameIn(image)); image = to; }
    else if (!/^(\/content\/|https:\/\/)/i.test(image)) image = "";
    const dayOnly = /^\d{4}-\d\d?-\d\d?$/.test(found.date || ""), at = found.date ? new Date(dayOnly ? `${found.date.replace(/-(\d)(?!\d)/g, "-0$1")}T12:00:00Z` : found.date) : null;
    const good = at && !Number.isNaN(at.getTime()) && at.getFullYear() < 9999;
    if (at && !good) notes.push("the date couldn't be read");
    const free = found.slug && !["post", "page"].some((k) => content.entry(k, found.slug)); // never in the place of another post
    const input = { title: (found.title || subject || name).slice(0, 300), date: good ? at.toISOString() : "", tags: found.tags || [], image, body, description: found.description || "", imageAlt: found.imageAlt || "", seoTitle: found.seoTitle || "", seoDescription: found.seoDescription || "",
      canonical: /^https?:\/\/[^\s"<>]+$/i.test(found.canonical || "") ? found.canonical : "", noHtml: true, draft: !publish || top.draft };
    let post;
    try { post = content.save("post", { ...input, slug: free ? found.slug : "" }); }
    catch (e) { if (!(e instanceof UserError) || !free) throw e; post = content.save("post", input); }
    const unused = [...pictures].filter(([k]) => !uploaded.has(k)).map(([, p]) => p.name);
    if (missing.length) notes.push(`pictures not attached: ${[...new Set(missing)].slice(0, 5).join(", ")}`);
    if (unused.length) notes.push(`pictures not used in the text: ${unused.slice(0, 5).join(", ")}`);
    if (ignored.length) notes.push(`files left out: ${ignored.slice(0, 5).join(", ")}`);
    const said = notes.join("; ");
    return { slug: post.slug, state: post.draft ? "draft" : post.live ? "published" : "scheduled", reason: said && `${said[0].toUpperCase()}${said.slice(1)}.` };
  } catch (e) {
    for (const url of added) { const path = content.mediaPath(url); if (path) rmSync(path, { force: true }); }
    if (e instanceof UserError) return { reason: e.message };
    throw e;
  }
}

async function take(client, uid, s) {
  const mail = await client.fetchOne(uid, { headers: true, size: true }, { uid: true });
  if (!mail || !mail.headers) return;
  const who = await checkSender(mail.headers, { sender: s.sender, secret: s.secret, checker: s.checker || checkerFor(s.host) });
  await accept(who, { top: mail.headers, size: mail.size, publish: s.publish, source: async () => (await client.fetchOne(uid, { source: { maxLength: largest } }, { uid: true })).source });
}

async function takeFromResend({ id }, r, publish) {
  let mail, source;
  try {
    mail = await oneEmail(r.key, id);
    const list = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string").flatMap((x) => addressParser(x, { flatten: true })).map((a) => (a.address || "").toLowerCase());
    if (r.address && ![mail.to, mail.cc, mail.bcc, mail.received_for].flatMap(list).includes(r.address)) return; // for something else in the same account
    const from = list(mail.from);
    // Said here already, so that nothing large is fetched for a stranger. The email itself is checked below.
    if (from.length === 1 && from[0] !== r.sender) return note({ sender: from[0].slice(0, 200), state: "rejected", reason: "This isn't your address." });
    source = await original(mail, largest);
  } catch (e) {
    if (!e.skip) throw e;
    return note({ sender: "Unknown sender", state: "rejected", reason: e.message });
  }
  if (!source) return note({ sender: r.sender, state: "rejected", reason: "It is larger than 25 MB." });
  const end = source.indexOf("\r\n\r\n"), top = end < 0 ? source : source.subarray(0, end + 4);
  const who = await checkSender(top, { sender: r.sender, secret: r.secret, verdict: mail.authentication ?? null });
  await accept(who, { top, size: source.length, publish, source: async () => source });
}

async function accept(who, { top, size, source, publish }) {
  const reject = (reason, extra = {}) => note({ ...who, state: "rejected", reason, ...extra });
  if (who.reason) return reject(who.server ? `${who.reason} (${who.server})` : who.reason);
  if (size > largest) return reject("It is larger than 25 MB.");
  // The same email can arrive twice, for example at two addresses. It makes one post.
  const key = createHash("sha256").update(who.id || top).digest("hex");
  if (get("SELECT 1 FROM mail_log WHERE key = ? AND state <> 'rejected'", key)) return;
  if (get("SELECT count(*) AS n FROM mail_log WHERE state <> 'rejected' AND at > ?", Date.now() - day).n >= perDay) return reject(`More than ${perDay} posts came by email in one day.`);
  const bytes = await source();
  // Written down before the post is made. If the blog stops half-way, it doesn't make the post a second time.
  const id = note({ ...who, key, state: "started", reason: "The blog stopped while it worked on this email. Look among your drafts, and send it again if it isn't there." });
  let r;
  try { const files = await readAttachments(bytes); r = files.reason ? files : makePost(who, files, publish === "yes"); }
  catch (e) { console.error("Email posting:", e); r = { reason: "Something went wrong while making the post. The details are in the blog's log." }; }
  run("UPDATE mail_log SET state = ?, reason = ?, slug = ? WHERE id = ?", r.state || "rejected", r.reason || "", r.slug || "", id);
}

let running;
// "after": also wait for a look that is going on, which may still use older settings
export async function checkMail(after = false) { if (after) while (running) await running; return (running ||= look().finally(() => { running = undefined; })); }
async function look() {
  const r = viaResend();
  if (r) return r.wrong.length ? undefined : lookAtResend(r);
  const s = read();
  if (!s.on) return;
  let problem = "", stopped = "";
  try {
    await withInbox(s, async (client) => {
      const { uidValidity, uidNext } = client.mailbox, place = String(uidValidity);
      if (s.place !== place) return write({ place, next: uidNext }); // the first look: only what comes from now on counts
      const uids = (client.mailbox.exists ? await client.search({ uid: `${s.next}:*` }, { uid: true }) : []) || [];
      for (const uid of uids.filter((n) => n >= Number(s.next)).sort((a, b) => a - b).slice(0, atOnce)) {
        const now = read();
        if (!now.on || now.place !== place) return; // switched off or changed meanwhile
        await take(client, uid, now);
        write({ next: uid + 1 });
      }
    });
  } catch (e) {
    problem = explain(e, s.host);
    if (e.authenticationFailed) stopped = "yes"; // asking again and again with a wrong password can lock a mailbox
    else if (!e.code) console.error("Email posting:", e.message);
  }
  write({ via: "", checkedAt: Date.now(), problem, stopped });
}

// An email can show up a little late, so each look goes back ten minutes and leaves out what it has seen. The first look
// goes back a day: someone who has just set this up may have sent an email already.
async function lookAtResend(r) {
  let problem = "";
  try {
    const s = read(), since = Number(s.resendSince) || Date.now() - day;
    let seen = s.resendSeen ? JSON.parse(s.resendSeen) : [], newest = since;
    if (!s.resendSince) write({ resendSince: since });
    const mails = await received(r.key, new Date(since - (s.resendSince ? 600_000 : 0)).toISOString());
    for (const mail of mails.filter((m) => !seen.some(([id]) => id === m.id)).slice(0, atOnce)) {
      const at = Date.parse(mail.created_at) || newest;
      await takeFromResend(mail, r, read().publish);
      newest = Math.max(newest, at);
      seen = [...seen, [mail.id, at]].filter(([, t]) => t >= newest - 2 * 600_000);
      write({ resendSince: newest, resendSeen: JSON.stringify(seen) });
    }
  } catch (e) {
    problem = explain(e, "Resend");
    if (!(e instanceof UserError) && !e.cause && e.name !== "TimeoutError") console.error("Email posting:", e.message);
  }
  write({ via: "resend", checkedAt: Date.now(), problem });
}
export function startMail() {
  const turn = () => { const s = read(); if (viaResend() || (s.on && !s.stopped)) checkMail().catch((e) => console.error("Email posting:", e)); };
  setTimeout(turn, 10_000).unref();
  setInterval(turn, every).unref();
}
