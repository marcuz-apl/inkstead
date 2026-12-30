// A stand-in for a mail server: one inbox, IMAP over TLS, with a certificate made for this run.
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer as createHttps } from "node:https";
import { createServer } from "node:tls";

const der = (tag, ...parts) => { const body = Buffer.concat(parts.map((p) => Buffer.from(p))), n = body.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]); };
const seq = (...p) => der(0x30, ...p), oid = (hex) => der(6, Buffer.from(hex, "hex"));
export function certificate(name = "localhost") {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const who = seq(der(0x31, seq(oid("550403"), der(12, Buffer.from(name))))), how = seq(oid("2a8648ce3d040302"));
  const when = (ms) => der(0x18, Buffer.from(new Date(ms).toISOString().replace(/[-:T]|\.\d+/g, "")));
  const more = der(0xa3, seq(seq(oid("551d13"), der(1, [255]), der(4, seq(der(1, [255])))), seq(oid("551d11"), der(4, seq(der(0x82, Buffer.from(name)))))));
  const serial = randomBytes(8); serial[0] = 1;
  const body = seq(der(0xa0, der(2, [2])), der(2, serial), how, who, seq(when(Date.now() - 86_400_000), when(Date.now() + 86_400_000)), who, publicKey.export({ type: "spki", format: "der" }), more);
  const cert = seq(body, how, der(3, [0], sign("sha256", body, privateKey)));
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n` };
}

export async function mailbox({ user, password, tls }) {
  const mails = [], seen = [], sockets = new Set();
  let next = 1, validity = 7;
  const server = createServer(tls, (socket) => {
    let data = "", inside = false;
    sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => {});
    const say = (line) => socket.write(`${line}\r\n`, "latin1");
    say("* OK [CAPABILITY IMAP4rev1] ready");
    socket.on("data", (d) => { data += d.toString("latin1"); for (let at; (at = data.indexOf("\r\n")) >= 0;) { const line = data.slice(0, at); data = data.slice(at + 2); answer(line); } });
    function answer(line) {
      const [tag, verb = "", ...rest] = line.split(" "), what = verb.toUpperCase() === "UID" ? `UID ${rest[0].toUpperCase()}` : verb.toUpperCase(), ok = (t = "done") => say(`${tag} OK ${t}`);
      seen.push(what);
      if (what === "CAPABILITY") { say("* CAPABILITY IMAP4rev1"); return ok(); }
      if (what === "LOGIN") { const [u, p] = rest.join(" ").match(/"(?:[^"\\]|\\.)*"|\S+/g).map((x) => x.replace(/^"|"$/g, "").replace(/\\(.)/g, "$1")); if (u === user && p === password) { inside = true; return ok(); } return say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`); }
      if (what === "LOGOUT") { say("* BYE bye"); ok(); return socket.end(); }
      if (!inside) return say(`${tag} NO sign in first`);
      if (what === "LIST" || what === "LSUB") { say(`* ${what} (\\HasNoChildren) "/" INBOX`); return ok(); }
      if (what === "SELECT" || what === "EXAMINE") { say(`* ${mails.length} EXISTS`); say("* FLAGS (\\Seen)"); say(`* OK [UIDVALIDITY ${validity}] ok`); say(`* OK [UIDNEXT ${next}] ok`); return ok(what === "EXAMINE" ? "[READ-ONLY] done" : "[READ-WRITE] done"); }
      const wanted = (set) => { const [a, b] = set.split(":"), last = mails.at(-1)?.uid || 0, end = b === "*" ? Math.max(last, 0) : Number(b || a), from = Math.min(Number(a), end); return mails.filter((m) => m.uid >= from && m.uid <= Math.max(Number(a), end)); };
      if (what === "UID SEARCH") { say(`* SEARCH ${(/ SINCE /i.test(line) ? mails.filter((m) => m.at >= Date.parse(rest.at(-1).replace(/"/g, ""))) : wanted(rest.at(-1))).map((m) => m.uid).join(" ")}`.trim()); return ok(); }
      if (what === "UID FETCH") {
        for (const m of wanted(rest[1])) {
          const part = /BODY(?:\.PEEK)?\[HEADER\]/i.test(line) ? ["BODY[HEADER]", m.raw.slice(0, m.raw.indexOf("\r\n\r\n") + 4)] : /BODY(?:\.PEEK)?\[\]/i.test(line) ? [/\[\]<0/.test(line) ? "BODY[]<0>" : "BODY[]", m.raw] : null;
          const text = part && Buffer.from(part[1]).toString("latin1");
          socket.write(`* ${mails.indexOf(m) + 1} FETCH (UID ${m.uid} RFC822.SIZE ${m.size ?? Buffer.byteLength(m.raw)}${part ? ` ${part[0]} {${text.length}}\r\n${text}` : ""})\r\n`, "latin1");
        }
        return ok();
      }
      ok();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, seen, renumber: () => { validity++; }, deliver: (raw, size, at = Date.now()) => { mails.push({ uid: next++, raw, size, at }); }, stop: () => { for (const s of sockets) s.destroy(); return new Promise((r) => server.close(r)); } };
}

// A stand-in for Resend: the list of emails that came in, one of them, and the original for download.
export async function resend({ key, tls }) {
  const mails = [], seen = [];
  let base, down = 0, blocked = false;
  const server = createHttps(tls, (req, res) => {
    const url = new URL(req.url, base), say = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    seen.push({ method: req.method, path: url.pathname, query: url.searchParams, key: req.headers.authorization });
    if (url.pathname.startsWith("/raw/") && blocked) return req.socket.destroy();
    if (url.pathname.startsWith("/raw/")) { const m = mails.find((x) => x.id === url.pathname.slice(5)); res.writeHead(m.gone ? 404 : 200); return res.end(m.source); }
    if (!req.headers["user-agent"]) return say(403, { message: "1010" });
    if (down) return say(down, { message: "Oops" });
    if (req.headers.authorization === "Bearer re_sending") return say(401, { name: "restricted_api_key", message: "This API key is restricted to only send emails." });
    if (req.headers.authorization !== `Bearer ${key}`) return say(400, { name: "validation_error", message: "API key is invalid" });
    const id = url.pathname.match(/^\/emails\/receiving\/(.+)$/)?.[1];
    if (id) { const m = mails.find((x) => x.id === id); return m.quota ? say(403, { name: "email_above_quota" }) : say(200, { ...m.row, authentication: m.authentication, raw: m.noRaw ? null : { download_url: `${base}/raw/${id}` } }); }
    const from = Date.parse(url.searchParams.get("start_date") || 0), all = mails.filter((m) => Date.parse(m.row.created_at) >= from).map((m) => m.row).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const limit = Number(url.searchParams.get("limit")), at = url.searchParams.has("after") ? all.findIndex((m) => m.id === url.searchParams.get("after")) + 1 : 0;
    say(200, { object: "list", has_more: at + limit < all.length, data: all.slice(at, at + limit) });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `https://localhost:${server.address().port}`;
  return { base, seen, fail: (status) => { down = status; }, block: (on) => { blocked = on; }, stop: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); },
    deliver: (source, { authentication = { spf: "pass", dkim: "pass", dmarc: "pass" }, to = ["post@blog.example"], at = Date.now(), from = "me@example.org", ...more } = {}) => {
      const id = randomBytes(8).toString("hex");
      mails.push({ id, source, authentication, ...more, row: { id, to, from, cc: [], bcc: [], subject: "x", created_at: new Date(at).toISOString() } });
      return id;
    } };
}

// An email as it lies in the mailbox, with the line of the receiving server at the top.
export function email({ from = "Edward <me@example.org>", subject = "quiet-river-9 My post", results = "mx.blog.example; dkim=pass header.d=example.org; dmarc=pass (p=REJECT) header.from=example.org", id = randomBytes(6).toString("hex"), files = {}, above = "", below = "" }) {
  const b = "next-part", parts = Object.entries(files).map(([name, body]) => `--${b}\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body).toString("base64").replace(/.{76}/g, "$&\r\n")}\r\n`);
  return `${above}${results ? `Authentication-Results: ${results}\r\n` : ""}${below}From: ${from}\r\nTo: blog@blog.example\r\nSubject: ${subject}\r\nMessage-ID: <${id}@example.org>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\nContent-Type: text/plain\r\n\r\nHello\r\n${parts.join("")}--${b}--\r\n`;
}
