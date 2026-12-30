// Email posting: collects the emails that came in for the blog, and turns those of the owner into drafts. They come from
// Resend, or else from a Gmail address or another mailbox. Both are only read, and nothing there is changed. Cloudflare can
// also hand emails over by itself: see cloudflare/. Which way, and its key or password, is in the file .env.
// The blog never sends an email.
import { createHash, timingSafeEqual } from "node:crypto";
import { rmSync } from "node:fs";
import { ImapFlow } from "imapflow";
import { addressParser } from "postal-mime";
import { env } from "./config.js";
import * as content from "./content.js";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";
import { readBody, send } from "./http.js";
import { checkSender, checkerFor, isDue, nameIn, nextLook, readAttachments, replacePictures, rhythm, rhythms, sentAt } from "./mail-check.js";
import { oneEmail, original, received, tryKey } from "./resend.js";

const day = 86_400_000, largest = 25 * 1024 * 1024, atOnce = 100, perDay = 20, keptRejected = 50;

// How far it got and what happened. In a table of its own, so it is never part of a backup.
const blank = { publish: "", every: "", place: "", next: "", resendSince: "", resendSeen: "", via: "", checkedAt: "", problem: "", handedAt: "" };
const read = () => ({ ...blank, ...Object.fromEntries(all("SELECT key, value FROM mail").map((r) => [r.key, r.value])) });
const write = (values) => transaction(() => { for (const [k, v] of Object.entries(values)) run("INSERT INTO mail VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", k, String(v)); });

// ---- What .env says -------------------------------------------------------

const isSecret = (v) => v.length >= 10 && !/\s/.test(v);
const isAddress = (v) => /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/.test(v);

// Read again each time, so a change works at once. "wrong" lists what is missing. null: nothing is filled in.
// With both a Resend key and a mailbox, Resend is used. Cloudflare works beside them, or alone ("cloudflare").
function setup() {
  const get = (name) => env(name).trim(), key = get("RESEND_API_KEY"), user = get("GMAIL_ADDRESS"), password = get("GMAIL_APP_PASSWORD"), handKey = get("CLOUDFLARE_EMAIL_KEY"), wrong = [];
  const s = { via: key ? "resend" : user || password ? "mailbox" : handKey ? "cloudflare" : "resend", handKey, sender: get("POST_SENDER").toLowerCase(), secret: get("POST_SECRET"), wrong };
  if (![key, user, password, handKey, s.sender, s.secret].some(Boolean)) return null;
  if (s.via === "resend") {
    Object.assign(s, { key, address: get("RESEND_ADDRESS").toLowerCase(), spare: !!(user && password) });
    if (!key) wrong.push("RESEND_API_KEY is empty. Fill it in, or GMAIL_ADDRESS and GMAIL_APP_PASSWORD instead.");
    else if (!/^[\x21-\x7e]+$/.test(key)) wrong.push("RESEND_API_KEY holds a space or a sign that no key has.");
    if (s.address && !isAddress(s.address)) wrong.push("RESEND_ADDRESS must be a whole address, such as post@example.resend.app.");
  } else if (s.via === "mailbox") {
    const host = get("MAILBOX_SERVER").toLowerCase() || "imap.gmail.com", port = get("MAILBOX_PORT") || "993";
    // Google shows an app password in four groups. The spaces between them don't belong to it.
    Object.assign(s, { host, port, address: user, password: host === "imap.gmail.com" ? password.replace(/\s/g, "") : password, checker: get("MAILBOX_CHECKER").toLowerCase() || checkerFor(host) });
    if (!user) wrong.push("GMAIL_ADDRESS is empty. It is the address of the blog's mailbox.");
    else if (!isAddress(user)) wrong.push("GMAIL_ADDRESS must be a whole address, such as yourblog@gmail.com.");
    if (!password) wrong.push("GMAIL_APP_PASSWORD is empty. It is an app password, not your normal one.");
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host)) wrong.push("MAILBOX_SERVER must be a name such as imap.example.org.");
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) wrong.push("MAILBOX_PORT must be a number. It is nearly always 993.");
    if (s.checker && !/^[a-z0-9.-]+$/.test(s.checker)) wrong.push("MAILBOX_CHECKER can only hold letters, numbers, points and hyphens.");
  }
  if (handKey && !/^[\x21-\x7e]{32,}$/.test(handKey)) wrong.push("CLOUDFLARE_EMAIL_KEY needs at least 32 letters and numbers, without spaces.");
  if (!s.sender) wrong.push("POST_SENDER is empty. It is the address you send from.");
  else if (!isAddress(s.sender)) wrong.push("POST_SENDER must be one whole address, such as you@example.org.");
  if (!s.secret) wrong.push("POST_SECRET is empty. It is the secret word for the subject.");
  else if (!isSecret(s.secret)) wrong.push("POST_SECRET needs at least 10 characters and no spaces.");
  return s;
}

// For the settings page: whether the key, the password and the secret word are there, but never what they are.
export function mailState() {
  const kept = read(), { publish, via, checkedAt, problem, handedAt } = kept, s = setup();
  const known = s && via === s.via ? { checkedAt, problem, next: Math.max(nextLook(kept), Date.now()) } : {}; // otherwise that was about the other way
  return { publish, every: rhythm(kept), rhythms, ...known, handedAt, on: !!s && !s.wrong.length, set: s && { via: s.via, collects: s.via !== "cloudflare", handed: !!s.handKey, gmail: s.host === "imap.gmail.com", address: s.address, sender: s.sender, spare: !!s.spare, wrong: s.wrong, hasKey: !!(s.key || s.password || (s.via === "cloudflare" && s.handKey)), hasSecret: !!s.secret },
    log: all("SELECT * FROM mail_log ORDER BY id DESC LIMIT 20").map((r) => ({ ...r, there: !!r.slug && !!content.entry("post", r.slug) })) };
}
export const saveMail = (form) => write({ publish: form.publish === "yes" ? "yes" : "", ...(Object.hasOwn(rhythms, form.every || "") && { every: form.every }) });

// ---- The connection -------------------------------------------------------

// Always encrypted from the first byte, and only with a server that can prove its name. The library writes no log,
// since a log could hold the password.
const connection = (s) => {
  const client = new ImapFlow({ host: s.host, port: Number(s.port), secure: true, auth: { user: s.address, pass: s.password }, logger: false, disableAutoIdle: true, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 60_000, tls: { minVersion: "TLSv1.2", rejectUnauthorized: true } });
  client.on("error", () => {}); // the waiting command fails too, and that one is reported
  return client;
};
function explain(e, host) {
  if (e instanceof UserError) return e.message;
  if (host === "Resend") return `Resend didn't answer, or this computer is offline${/^[A-Z_]{3,40}$/.test(e.cause?.code || "") ? ` (${e.cause.code})` : ""}.`;
  if (e.authenticationFailed) return "The mail server refused the address or password. Gmail needs an app password here, not your normal one. Checking goes on when the password in .env changes.";
  if (["ENOTFOUND", "EAI_AGAIN"].includes(e.code)) return `There is no mail server called ${host}, or this computer is offline.`;
  if (/CERT|SELF_SIGNED|ISSUER|ALTNAME|SIGNATURE/.test(e.code || "")) return `${host} could not prove that it is the right server, so nothing was sent to it.`;
  if (/SSL|TLS|EPROTO/.test(e.code || "")) return "The mail server didn't offer an encrypted connection on this port. It is nearly always 993.";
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

export async function testMail() {
  const s = setup();
  if (!s) throw new UserError("Nothing is filled in yet. The steps are above.");
  if (s.wrong.length) throw new UserError(s.wrong.join(" "));
  if (s.via === "cloudflare") throw new UserError("Cloudflare hands the emails over by itself. To try it, send one.");
  try {
    if (s.via === "resend") { const whole = await tryKey(s.key); return { message: `Connected. Resend accepted the key, and ${whole ? "the blog can collect the emails that came in." : "no email could be downloaded as a try yet. Send one, then test again."}` }; }
    const count = await withInbox(s, (c) => c.mailbox.exists);
    return { message: `Connected. The connection is encrypted, and the inbox holds ${count} email${count === 1 ? "" : "s"}.` };
  } catch (e) { throw new UserError(explain(e, s.via === "resend" ? "Resend" : s.host)); }
}

// ---- Emails ---------------------------------------------------------------

const note = (r) => {
  const { lastInsertRowid } = run("INSERT INTO mail_log (at, sender, subject, state, reason, slug, key) VALUES (?, ?, ?, ?, ?, ?, ?)", Date.now(), r.sender || "", r.subject || "", r.state, r.reason || "", r.slug || "", r.key || "");
  run("DELETE FROM mail_log WHERE state = 'rejected' AND id NOT IN (SELECT id FROM mail_log WHERE state = 'rejected' ORDER BY id DESC LIMIT ?)", keptRejected);
  return lastInsertRowid;
};

function makePost({ subject }, { name, text, pictures, ignored }, publish, sent) {
  const top = content.readMarkdown(text), notes = [], added = [];
  if (top.error) return { reason: `The lines between --- at the top of the file couldn't be read: ${top.error}.` };
  const { found } = top, uploaded = new Map();
  const place = (key) => {
    if (!uploaded.has(key) && pictures.has(key)) { const p = pictures.get(key), m = content.addMedia(p.name, p.bytes); added.push(m.url); uploaded.set(key, m.url); }
    return uploaded.get(key) || "";
  };
  try {
    let { text: body, missing } = replacePictures(top.body, place);
    let image = found.image || "";
    if (nameIn(image)) { const to = place(nameIn(image)); if (!to) missing.push(nameIn(image)); image = to; }
    else if (!/^(\/content\/|https:\/\/)/i.test(image)) image = "";
    // Pictures that the text doesn't name go into the post too: one as the main image if there is none, the others at the end.
    const extra = [...pictures.keys()].filter((k) => !uploaded.has(k)).map((k) => ({ url: place(k), name: pictures.get(k).name }));
    const atEnd = image ? extra : extra.slice(1);
    if (!image && extra.length) image = extra[0].url;
    if (atEnd.length) body = `${body.trimEnd()}\n\n${atEnd.map((p) => `![](${p.url})`).join("\n\n")}\n`;
    const dayOnly = /^\d{4}-\d\d?-\d\d?$/.test(found.date || ""), at = found.date ? new Date(dayOnly ? `${found.date.replace(/-(\d)(?!\d)/g, "-0$1")}T12:00:00Z` : found.date) : null;
    const good = at && !Number.isNaN(at.getTime()) && at.getFullYear() < 9999;
    // What is published by itself has the time of the email, whatever date the file gives. A draft keeps the date of the file.
    const now = publish && !top.draft;
    if (at && !good && !now) notes.push("the date couldn't be read");
    const free = found.slug && !["post", "page"].some((k) => content.entry(k, found.slug)); // never in the place of another post
    const input = { title: (found.title || subject || name).slice(0, 300), date: now ? new Date(sent).toISOString() : good ? at.toISOString() : "", tags: found.tags || [], image, body, description: found.description || "", imageAlt: found.imageAlt || "", seoTitle: found.seoTitle || "", seoDescription: found.seoDescription || "",
      canonical: /^https?:\/\/[^\s"<>]+$/i.test(found.canonical || "") ? found.canonical : "", noHtml: true, draft: !now };
    let post;
    try { post = content.save("post", { ...input, slug: free ? found.slug : "" }); }
    catch (e) { if (!(e instanceof UserError) || !free) throw e; post = content.save("post", input); }
    if (missing.length) notes.push(`pictures not attached: ${[...new Set(missing)].slice(0, 5).join(", ")}`);
    if (extra.length > atEnd.length) notes.push(`main image: ${extra[0].name}`);
    if (atEnd.length) notes.push(`added at the end: ${atEnd.slice(0, 5).map((p) => p.name).join(", ")}${atEnd.length > 5 ? ` and ${atEnd.length - 5} more` : ""}`);
    if (ignored.length) notes.push(`files left out: ${ignored.slice(0, 5).join(", ")}`);
    const said = notes.join("; ");
    return { slug: post.slug, state: post.draft ? "draft" : "published", reason: said && `${said[0].toUpperCase()}${said.slice(1)}.` };
  } catch (e) {
    for (const url of added) { const path = content.mediaPath(url); if (path) rmSync(path, { force: true }); }
    if (e instanceof UserError) return { reason: e.message };
    throw e;
  }
}

async function take(client, uid, s, publish) {
  const mail = await client.fetchOne(uid, { headers: true, size: true }, { uid: true });
  if (!mail || !mail.headers) return;
  const who = await checkSender(mail.headers, s);
  await accept(who, { top: mail.headers, size: mail.size, publish, source: async () => (await client.fetchOne(uid, { source: { maxLength: largest } }, { uid: true })).source });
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
  await accept(who, { top, size: source.length, publish, arrived: Date.parse(mail.created_at), source: async () => source });
}

// One after the other, so the same email can't become two posts when it comes twice at the same moment.
let last = Promise.resolve();
function accept(...email) {
  const mine = last.then(() => decide(...email));
  last = mine.catch(() => {});
  return mine;
}
// Gives false when the blog itself failed, so that whoever brought the email can bring it again.
async function decide(who, { top, size, source, publish, arrived }) {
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
  let r, failed = false;
  try { const files = await readAttachments(bytes); r = files.reason ? files : makePost(who, files, publish === "yes", sentAt(who.sent, arrived)); }
  catch (e) { console.error("Email posting:", e); failed = true; r = { reason: "Something went wrong while making the post. The details are in the blog's log." }; }
  run("UPDATE mail_log SET state = ?, reason = ?, slug = ? WHERE id = ?", r.state || "rejected", r.reason || "", r.slug || "", id);
  return !failed;
}

let running, refused = ""; // the mailbox and password that were refused: asking again and again can lock a mailbox
const which = (s) => JSON.stringify([s?.via, s?.key, s?.host, s?.port, s?.address, s?.password, s?.sender, s?.secret]);
export const checkMail = () => (running ||= look().finally(() => { running = undefined; }));
async function look() {
  const s = setup();
  if (s && !s.wrong.length && s.via !== "cloudflare") await (s.via === "resend" ? lookAtResend(s) : lookInMailbox(s));
}

// The first look goes back a day: someone who has just set this up may have sent an email already.
async function lookInMailbox(s) {
  let problem = "";
  refused = "";
  try {
    await withInbox(s, async (client) => {
      const { uidValidity, uidNext, exists } = client.mailbox, place = `${s.host} ${s.address} ${uidValidity}`;
      let { place: was, next } = read();
      if (was !== place) {
        const recent = (exists ? await client.search({ since: new Date(Date.now() - day) }, { uid: true }) : []) || [];
        next = recent.reduce((a, b) => Math.min(a, b), uidNext);
        write({ place, next });
      }
      const uids = (exists ? await client.search({ uid: `${next}:*` }, { uid: true }) : []) || [];
      for (const uid of uids.filter((n) => n >= Number(next)).sort((a, b) => a - b).slice(0, atOnce)) {
        if (which(setup()) !== which(s)) return; // changed meanwhile
        await take(client, uid, s, read().publish);
        write({ next: uid + 1 });
      }
    });
  } catch (e) {
    problem = explain(e, s.host);
    if (e.authenticationFailed) refused = which(s);
    else if (!e.code) console.error("Email posting:", e.message);
  }
  write({ via: "mailbox", checkedAt: Date.now(), problem });
}

// An email can show up a little late, so each look goes back ten minutes and leaves out what it has seen.
// The first look goes back a day here too.
async function lookAtResend(r) {
  let problem = "";
  try {
    const s = read(), since = Number(s.resendSince) || Date.now() - day;
    let seen = s.resendSeen ? JSON.parse(s.resendSeen) : [], newest = since;
    if (!s.resendSince) write({ resendSince: since });
    const mails = await received(r.key, new Date(since - (s.resendSince ? 600_000 : 0)).toISOString());
    for (const mail of mails.filter((m) => !seen.some(([id]) => id === m.id)).slice(0, atOnce)) {
      if (which(setup()) !== which(r)) return; // changed meanwhile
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

// Cloudflare's Worker hands over one whole email, with the key that both know. 202 means that the blog has dealt with it,
// also when it refused it: then it is in the list of refused emails. After any other answer the email is sent again later.
// The check of the sender is the line that Cloudflare puts at the very top of each email.
const sameKey = (a, b) => timingSafeEqual(...[a, b].map((t) => createHash("sha256").update(t).digest()));
export async function handOver(ctx) {
  const s = setup(), answer = (status, text) => send(ctx, status, "text/plain; charset=utf-8", text, { "cache-control": "no-store" });
  if (!s?.handKey || s.wrong.length) return answer(404, "Email posting through Cloudflare is off.");
  if (!sameKey(ctx.req.headers.authorization || "", `Bearer ${s.handKey}`)) return answer(401, "That isn't the key.");
  const source = await readBody(ctx.req, largest + 1024 * 1024), end = source.indexOf("\r\n\r\n"), top = end < 0 ? source : source.subarray(0, end + 4);
  const who = await checkSender(top, { sender: s.sender, secret: s.secret, checker: "mx.cloudflare.net" });
  const done = await accept(who, { top, size: source.length, publish: read().publish, source: async () => source });
  write({ handedAt: Date.now() });
  if (done === false) return answer(500, "Something went wrong while making the post.");
  answer(202, "Received");
}
export function startMail() {
  run(`DELETE FROM mail WHERE key NOT IN (${Object.keys(blank).map(() => "?").join()})`, ...Object.keys(blank)); // version 0.6.0 kept the mailbox and its password here
  const turn = (first) => {
    const s = setup();
    if (!s || s.wrong.length || s.via === "cloudflare" || which(s) === refused) return;
    const kept = read();
    if (first || kept.via !== s.via || isDue(kept)) checkMail().catch((e) => console.error("Email posting:", e));
  };
  setTimeout(turn, 10_000, true).unref();
  setInterval(turn, 60_000).unref();
}
