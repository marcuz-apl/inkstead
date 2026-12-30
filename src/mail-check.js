// Decides whether an email may become a post. Nothing here reads or writes anything, so it is easy to test.
import { createHash, timingSafeEqual } from "node:crypto";
import PostalMime, { addressParser } from "postal-mime";

// Anyone can write any address in the From line. The server that receives an email checks whether it really came from
// there, and writes what it found in a line at the top. These servers sign that line with a name of their own.
const knownCheckers = { "imap.gmail.com": "mx.google.com", "imap.googlemail.com": "mx.google.com", "imap.fastmail.com": "messagingengine.com" };
export const checkerFor = (host) => knownCheckers[(host || "").toLowerCase()] || "";

const clean = (text) => String(text || "").replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").trim();
const within = (name, whole) => !!whole && (name === whole || name.endsWith(`.${whole}`));

// "server.example; dmarc=pass (a remark) header.from=example.org; dkim=pass header.d=example.org"
// Remarks and quoted text can hold words of the sender, so they are taken out before anything is read.
export function readResults(line) {
  let plain = "", depth = 0, quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && (depth || quoted)) { i++; continue; }
    if (quoted) { if (c === '"') { quoted = false; plain += "?"; } continue; }
    if (c === '"' && !depth) { quoted = true; continue; }
    if (c === "(") { depth++; continue; }
    if (c === ")" && depth) { depth--; plain += " "; continue; }
    if (!depth) plain += c;
  }
  if (depth || quoted) return { server: "", results: [] };
  const [first, ...parts] = plain.toLowerCase().split(";");
  const server = first.trim().split(/\s+/)[0] || "";
  if (server.includes("=")) return { server: "", results: [] };
  return { server, results: parts.map((part) => {
    const words = part.trim().replace(/\s*=\s*/g, "=").split(/\s+/), [method, result] = (words[0] || "").split("=");
    return { method, result, props: Object.fromEntries(words.slice(1).filter((w) => w.includes("=")).map((w) => [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)])) };
  }).filter((r) => r.result) };
}

const same = (a, b) => timingSafeEqual(...[a, b].map((t) => createHash("sha256").update(t.normalize("NFKC").toLowerCase()).digest()));

// The top of an email: { sender, subject } when all is well, { sender, subject, reason } when not.
// "sent" is when it was sent, or 0. "subject" never holds the secret word. "verdict" is what Resend found out about the sender, or null. Without it,
// the line of the mail server at the top of the email counts.
export async function checkSender(head, { sender: allowed, secret, checker, verdict }) {
  const mail = await PostalMime.parse(head), of = (key) => mail.headers.filter((h) => h.key === key).map((h) => h.value);
  const people = of("from").flatMap((v) => addressParser(v, { flatten: true })), sender = clean(people[0]?.address).toLowerCase().slice(0, 200);
  const no = (reason, extra = {}) => ({ sender: sender || "Unknown sender", subject: "", reason, ...extra });
  if (of("from").length !== 1 || people.length !== 1) return no("It has no sender, or more than one.");
  if (sender !== allowed.toLowerCase()) return no("This isn't your address.");

  const domain = sender.split("@").pop();
  if (verdict !== undefined) {
    // "gray" for DMARC means that the domain has no rule for it. Then its signature decides, and "pass" there means that it is of the same domain.
    if (!verdict?.dmarc) return no("Resend didn't say whether the sender is real.");
    if (verdict.dmarc !== "pass" && !(verdict.dmarc === "gray" && verdict.dkim === "pass")) return no("The sender could not be proved to be real.");
  } else {
    // Only the topmost line counts: the receiving server puts its own above anything the sender wrote.
    const [line] = of("authentication-results"), { server, results } = readResults(line || "");
    if (!line) return no("The mail server didn't say whether the sender is real.");
    if (!within(server, checker.toLowerCase())) return no(checker ? "The check of the sender didn't come from your mail server." : "Your mail server isn't named yet, so its check of the sender can't be trusted. If you sent this email yourself, put this name in .env as MAILBOX_CHECKER.", { server: clean(server).slice(0, 100) });
    const about = (method) => results.filter((r) => r.method === method);
    const dmarc = about("dmarc"), dkim = about("dkim").some((r) => {
      const by = r.props["header.d"] || (r.props["header.i"] || "").split("@").pop();
      return r.result === "pass" && by.includes(".") && within(domain, by);
    });
    if (dmarc.length ? !dmarc.every((r) => r.result === "pass" && (!r.props["header.from"] || r.props["header.from"] === domain)) : !dkim) return no("The sender could not be proved to be real.");
  }

  // The secret word is the first or the last word of the subject
  const words = clean(mail.subject).split(/\s+/).filter(Boolean);
  if (!words.length) return no("The secret word is missing from the subject.");
  if (same(words[0], secret)) words.shift();
  else if (same(words.at(-1), secret)) words.pop();
  else return no("The secret word is missing from the subject, or it isn't right.");
  return { sender, subject: words.filter((w) => !same(w, secret)).join(" ").slice(0, 300), id: clean(mail.messageId).slice(0, 500), sent: Date.parse(mail.date) || 0 };
}

// ---- What is attached -----------------------------------------------------

const starts = (bytes, text, at = 0) => bytes.subarray(at, at + text.length).toString("latin1") === text;
// By its first bytes, not by its name. SVG isn't taken, since it can hold scripts.
const pictureKind = (b) => (starts(b, "\x89PNG\r\n\x1a\n") ? ".png" : starts(b, "\xff\xd8\xff") ? ".jpg" : starts(b, "GIF87a") || starts(b, "GIF89a") ? ".gif" : starts(b, "RIFF") && starts(b, "WEBP", 8) ? ".webp" : starts(b, "ftypavif", 4) ? ".avif" : "");
const maxText = 1024 * 1024, maxPictures = 100;

export async function readAttachments(source) {
  const mail = await PostalMime.parse(source, { attachmentEncoding: "arraybuffer" }), pictures = new Map(), ignored = [], texts = [];
  for (const a of mail.attachments) {
    const name = clean(a.filename).split(/[\\/]/).pop().slice(0, 150), bytes = Buffer.from(a.content);
    if (/\.(md|markdown)$/i.test(name)) { texts.push({ name, bytes }); continue; }
    const kind = pictureKind(bytes);
    if (kind && pictures.size < maxPictures) {
      // Pictures pasted into an email often have the same name, or none. All are kept, and the text means the first.
      const whole = name || `picture${kind}`;
      let key = whole.toLowerCase();
      for (let n = 2; pictures.has(key); n++) key = `${whole.toLowerCase()}/${n}`;
      pictures.set(key, { name: whole.replace(/\.[^.]*$/, "") + kind, bytes });
    }
    else if (name) ignored.push(name);
  }
  if (!texts.length) return { reason: "There is no .md file attached." };
  if (texts.length > 1) return { reason: "There is more than one .md file attached. Send one email for each post." };
  const [{ name, bytes }] = texts;
  if (bytes.length > maxText) return { reason: "The .md file is larger than 1 MB." };
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return { reason: "The .md file isn't saved as UTF-8 text." }; }
  if (text.includes("\0")) return { reason: "The .md file isn't text." };
  return { name: name.replace(/\.[^.]*$/, ""), text, pictures, ignored };
}

const lastPart = (url) => { let name = url.split(/[?#]/)[0].split(/[\\/]/).pop(); try { name = decodeURIComponent(name); } catch { /* a % that means itself */ } return name.toLowerCase(); };
const elsewhere = (url) => /^([a-z][a-z\d+.-]+:|\/\/|\/content\/|#)/i.test(url);
export const nameIn = (url) => (elsewhere(url) ? "" : lastPart(url));

// Gives each picture in the text its new address. "find" gets the file name and returns the address or "".
export function replacePictures(text, find) {
  const missing = new Set();
  const swap = (whole, before, url, after) => {
    const name = nameIn(url.replace(/^<|>$/g, ""));
    if (!name) return whole;
    const to = find(name);
    if (!to) { missing.add(name); return whole; }
    return before + to + after;
  };
  // Code comes first in this pattern, so what looks like a picture inside it stays as it is.
  const out = text.replace(/(^|\n)([ \t>]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t>]*\3[`~]*[ \t]*(?=\n|$)|$)|(`+)(?!`)[^\n]*?[^`\n]\4(?!`)|(!\[[^\]\n]*\]\(\s*)(<[^>\n]+>|[^)\s]+)|(\n {0,3}\[[^\]\n]+\]:[ \t]*)(<[^>\n]+>|\S+\.(?:png|jpe?g|gif|webp|avif)\b)/gi,
    (whole, _a, _b, _c, _d, before, url, label, target) => (before ? swap(whole, before, url, "") : label ? swap(whole, label, target, "") : whole));
  return { text: out, missing: [...missing] };
}

// ---- When -----------------------------------------------------------------

const minute = 60_000;
// How often it looks, in minutes. After a problem it tries again sooner.
export const rhythms = { 5: "Every 5 minutes", 15: "Every 15 minutes", 30: "Every 30 minutes", 60: "Every hour", 120: "Every 2 hours", 360: "Every 6 hours", 720: "Every 12 hours", 1440: "Once a day" };
export const rhythm = (s) => (Object.hasOwn(rhythms, s.every) ? Number(s.every) : 5);
export const nextLook = (s) => Number(s.checkedAt) + (s.problem ? 5 : rhythm(s)) * minute;
// Asked once a minute, so half a minute early counts. A clock that was set back doesn't stop it.
export const isDue = (s, now = Date.now()) => now >= nextLook(s) - minute / 2 || Number(s.checkedAt) > now;

// The clock of the sending device can be wrong. An email isn't sent after it arrived, and a post isn't published in the future.
export const sentAt = (sent, arrived, now = Date.now()) => { const latest = Math.min(arrived || Infinity, now); return sent > 0 && sent < latest ? sent : latest; };
