import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { inflateRawSync } from "node:zlib";
import { isDue, readResults, replacePictures, sentAt } from "../src/mail-check.js";
import { start } from "./helper.js";
import { certificate, email, mailbox } from "./mailbox.js";

const secret = "quiet-river-9", password = "app password of the mailbox", png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("rest")]);
// What .env holds. The blog reads it again each time.
const save = (more = {}) => writeFileSync(join(blog.dir, ".env"), Object.entries({ GMAIL_ADDRESS: "blog@blog.example", GMAIL_APP_PASSWORD: password, MAILBOX_SERVER: "localhost", MAILBOX_PORT: box.port, MAILBOX_CHECKER: "mx.blog.example", POST_SENDER: "Me@example.org", POST_SECRET: secret, ...more }).map(([k, v]) => `${k}=${v}\n`).join(""));
let blog, box, dir;
before(async () => {
  const tls = certificate();
  dir = mkdtempSync(join(tmpdir(), "inkstead-mail-"));
  writeFileSync(join(dir, "ca.pem"), tls.cert);
  box = await mailbox({ user: "blog@blog.example", password, tls });
  blog = await start({}, { NODE_EXTRA_CA_CERTS: join(dir, "ca.pem") });
  await blog.setup();
});
after(async () => { await blog.stop(); await box.stop(); rmSync(dir, { recursive: true, force: true }); });

const card = async () => (await (await blog.get("/admin/settings/advanced")).text()).match(/<section class="sheet" id="email">[\s\S]*?<\/section>/)[0];
const posts = () => readdirSync(join(blog.dir, "data/content/posts"), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => f.split(/[\\/]/).pop()).sort();
const look = () => blog.form("/admin/settings/email/check", {});
const send = async (mail, size) => { const was = posts(); box.deliver(typeof mail === "string" ? mail : email(mail), size); await look(); return { made: posts().filter((p) => !was.includes(p)), row: (await card()).match(/Latest emails[\s\S]*?<li>([\s\S]*?)<\/li>/)?.[1].replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ") }; };
const refused = async (mail, reason, size) => { const r = await send(mail, size); assert.deepEqual(r.made, []); assert.match(r.row, reason); assert.match(r.row, /Refused/); return r.row; };
const files = { "post.md": "Text" };

test("email posting is off until .env is filled in, and only for the owner", async () => {
  assert.match(await card(), /Off<\/span>[\s\S]*With a Gmail address instead/);
  save({ GMAIL_APP_PASSWORD: "", POST_SECRET: "short" });
  assert.match(await card(), /Off<\/span>[\s\S]*GMAIL_APP_PASSWORD is empty[\s\S]*POST_SECRET needs at least 10/);
  save({ GMAIL_ADDRESS: "", GMAIL_APP_PASSWORD: "" });
  assert.match(await card(), /RESEND_API_KEY is empty\. Fill it in, or GMAIL_ADDRESS/);
  await look();
  save();
  for (const path of ["/admin/api/email/test", "/admin/settings/email", "/admin/settings/email/check"]) {
    assert.notEqual((await blog.post(path, "", { cookie: "" })).status, 200);
    assert.equal((await blog.post(path, "", { origin: "https://evil.example" })).status, 403);
  }
  assert.deepEqual(box.seen, []);
});
test("the connection is tested, always encrypted, and nothing secret comes back", async () => {
  const tryIt = async (v) => { save(v); const r = await blog.post("/admin/api/email/test", ""); return { status: r.status, ...(await r.json()) }; };
  assert.match((await tryIt()).message, /Connected/);
  assert.match((await tryIt({ GMAIL_APP_PASSWORD: "wrong" })).error, /refused/);
  const other = await mailbox({ user: "x", password: "x", tls: certificate() }); // a certificate nobody vouches for
  assert.match((await tryIt({ MAILBOX_PORT: other.port })).error, /could not prove/);
  assert.deepEqual(other.seen, []);
  await other.stop();
  assert.match((await tryIt({ MAILBOX_PORT: new URL(blog.base).port })).error, /encrypted/);
  save();
  const page = await card();
  assert.match(page, /On<\/span>[\s\S]*Collected from a mailbox[\s\S]*blog@blog\.example[\s\S]*me@example\.org/);
  for (const s of [secret, password]) assert.ok(!page.includes(s));
  const zip = Buffer.from(await (await blog.get("/admin/backup")).arrayBuffer()), settingsFile = inflateRawSync(zip.subarray(30 + zip.readUInt16LE(26) + zip.readUInt16LE(28))).toString(); // the first file in it
  assert.match(settingsFile, /"title": "Inkstead"/);
  for (const s of [secret, password, "mx.blog.example", "blog@blog.example", "me@example.org", "localhost"]) assert.ok(!settingsFile.toLowerCase().includes(s));
});
test("the first look also takes emails of the last day, but nothing older", async () => {
  box.deliver(email({ files: { "a.md": "# Too old" } }), undefined, Date.now() - 3 * 86_400_000);
  box.deliver(email({ files: { "a.md": "# Just before" } }));
  await look();
  assert.deepEqual(posts(), ["just-before.md"]);
});
test("an email with a Markdown file becomes a draft, with its pictures", async () => {
  const text = "---\r\ntitle: From my phone\r\ndate: 2026-03-04\r\ntags: [Linux, NAS]\r\nsummary: Short.\r\ncover: img/top.png\r\nslug: phone\r\n---\r\n\r\n# From my phone\r\n\r\n![Rack](img/my%20rack.png \"T\") `![x](img/top.png)` ![no](gone.png)\r\n\r\n<script>alert(1)</script>\r\n\r\n<b onclick=\"x()\">bold</b> [a](javascript:alert(1))\r\n\r\n| a | b |\r\n| - | - |\r\n| 1 | 2 |\r\n";
  const r = await send({ files: { "note.md": text, "My Rack.PNG": png, "top.png": png, "extra.png": png, "evil.svg": "<svg onload='x()'/>", "run.exe": "MZ", "fake.png": "<script>" } });
  assert.deepEqual(r.made, ["phone.md"]);
  assert.match(r.row, /My post .* me@example\.org .*Pictures not attached: gone\.png; added at the end: extra\.png; files left out: evil\.svg, run\.exe, fake\.png\. Draft/);
  assert.ok(!r.row.includes(secret));
  const file = blog.read("posts/phone.md");
  assert.match(file, /title: From my phone\ndate: 2026-03-04T12:00:00Z\ntags: \[Linux, NAS\]\nimage: \/content\/images\/\d+\/\d+\/top\.png\ndescription: Short\.\nhtml: false\ndraft: true\n---\n\n!\[Rack\]\(\/content\/images\/\d+\/\d+\/my-rack\.png "T"\) `!\[x\]\(img\/top\.png\)` !\[no\]\(gone\.png\)\n/);
  assert.ok(!file.includes("# From my phone"));
  assert.equal((await blog.get("/phone/")).status, 404);
  const names = readdirSync(join(blog.dir, "data/content"), { recursive: true }).join();
  assert.match(names, /images[\\/]\d+[\\/]\d+[\\/]extra\.png/);
  assert.match(file, /\n\n!\[\]\(\/content\/images\/\d+\/\d+\/extra\.png\)\n$/);
  for (const n of ["evil", "run", "fake"]) assert.ok(!names.includes(n), n);
});
test("HTML in such a post is text, everywhere, until the owner allows it", async () => {
  const seen = async () => (await (await blog.get("/admin/posts/view/phone")).text()).match(/<div class="prose[\s\S]*/)[0];
  assert.match(await seen(), /&lt;script&gt;alert\(1\)/);
  assert.doesNotMatch(await seen(), /<b onclick|href="javascript/);
  assert.match(await seen(), /<table>/);
  assert.match(await (await blog.get("/admin/posts/edit/phone")).text(), /id="html-allow"/);
  const drawn = async (noHtml) => (await (await blog.post("/admin/api/render", JSON.stringify({ body: "<i>x</i>", noHtml }))).json()).html;
  assert.deepEqual([await drawn(true), await drawn(false)], ["<p>&lt;i&gt;x&lt;/i&gt;</p>\n", "<p><i>x</i></p>\n"]);
  await blog.form("/admin/posts/bulk", { slug: "phone", action: "tag", value: "Mail" }); // other changes keep the line
  assert.match(blog.read("posts/phone.md"), /html: false/);
  const hash = (await (await blog.get("/admin/posts/edit/phone")).text()).match(/"hash":"([^"]+)"/)[1];
  const r = await blog.save("post", { title: "From my phone", slug: "phone", oldSlug: "phone", hash, draft: true, body: "<b>ok</b>", noHtml: false });
  assert.equal(r.status, 200);
  assert.doesNotMatch(blog.read("posts/phone.md"), /html: false/);
  assert.match(await seen(), /<b>ok<\/b>/);
});
test("faked and wrong emails are refused, without an answer", async () => {
  await refused({ files, from: "Someone <you@evil.example>" }, /isn't your address/);
  await refused({ files, from: "\"me@example.org\" <you@evil.example>" }, /isn't your address/);
  await refused({ files, from: "me@example.org, you@evil.example" }, /more than one/);
  await refused({ files, below: "From: me@example.org\r\n" }, /more than one/);
  await refused({ files, results: "" }, /didn't say/);
  await refused({ files, results: "mx.blog.example; dmarc=fail header.from=example.org" }, /proved/);
  await refused({ files, results: "mx.blog.example; spf=pass smtp.mailfrom=me@example.org" }, /proved/);
  await refused({ files, results: "mx.blog.example; dkim=pass header.d=evil.example" }, /proved/);
  await refused({ files, results: "mx.blog.example; dmarc=pass header.from=evil.example" }, /proved/);
  await refused({ files, results: "mx.blog.example; dmarc=fail (dmarc=pass header.from=example.org) header.from=example.org; dkim=pass header.d=example.org" }, /proved/);
  await refused({ files, results: "mx.blog.example; spf=fail smtp.mailfrom=\"x; dmarc=pass header.from=example.org\"" }, /proved/);
  // A good line written by the sender lies below that of the server, or carries another name
  await refused({ files, results: "mx.blog.example; dmarc=fail", below: "Authentication-Results: mx.blog.example; dmarc=pass header.from=example.org\r\n" }, /proved/);
  assert.match(await refused({ files, results: "evil.example; dmarc=pass header.from=example.org" }, /didn't come from your mail server/), /\(evil\.example\)/);
  await refused({ files, results: "mx.blog.example.evil.example; dmarc=pass header.from=example.org" }, /didn't come from/);
  await refused({ files, subject: "My post" }, /secret word/);
  await refused({ files, subject: "" }, /secret word/);
  await refused({ files, subject: "My quiet-river-9 post" }, /secret word/);
  await refused({ files, subject: "quiet-river-99 post" }, /secret word/);
  await refused({ files: {} }, /no \.md file/);
  await refused({ files: { "a.md": "a", "b.md": "b" } }, /more than one \.md/);
  await refused({ files: { "a.md": Buffer.from([0x41, 0xff, 0xfe]) } }, /UTF-8/);
  await refused({ files: { "a.md": "x".repeat(1024 * 1024 + 1) } }, /1 MB/);
  await refused({ files: { "a.md": "---\ntitle: [oops\n---\nx" } }, /couldn't be read/);
  await refused(email({ files }), /25 MB/, 26 * 1024 * 1024);
  assert.ok(box.seen.includes("EXAMINE"));
  assert.ok(!box.seen.some((c) => ["SELECT", "UID STORE", "APPEND", "UID MOVE", "UID COPY", "EXPUNGE"].includes(c))); // the mailbox is only read
});
test("the same email makes one post, and no post is ever replaced", async () => {
  const once = email({ id: "same", subject: "Weekend walk QUIET-RIVER-9", files });
  assert.deepEqual((await send(once)).made, ["weekend-walk.md"]);
  assert.deepEqual((await send(once)).made, []);
  await look();
  const before = blog.read("posts/weekend-walk.md");
  assert.match(before, /title: Weekend walk\n/);
  assert.deepEqual((await send({ files: { "x.md": "---\ntitle: Other\nslug: weekend-walk\n---\nOther" } })).made, ["other.md"]);
  assert.deepEqual((await send({ files: { "x.md": "# Weekend walk\n\nOther" } })).made, ["weekend-walk-2.md"]);
  assert.equal(blog.read("posts/weekend-walk.md"), before);
  assert.deepEqual((await send({ files: { "x.md": "---\ntitle: Login\nslug: admin\n---\nx" } })).made, ["login.md"]); // an address of the blog itself
  box.renumber(); // the server numbers its emails anew: nothing is read twice
  assert.equal((await look()).status, 303);
  assert.equal(posts().length, 6);
});
test("publishing at once is a choice, and a draft in the file stays a draft", async () => {
  assert.equal((await blog.form("/admin/settings/email", { publish: "yes" })).status, 303);
  assert.match((await send({ files: { "x.md": "# Out now\n\n<img src=x onerror=alert(1)>" } })).row, /Published/);
  const page = await (await blog.get("/out-now/")).text();
  assert.match(page, /&lt;img src=x/);
  assert.match((await send({ files: { "x.md": "---\ntitle: Wait\ndraft: true\n---\nx" } })).row, /Draft/);
  // The time of the email counts, not the date in the file or a sending clock that is ahead
  const an = new Date(Date.now() - 5 * 3_600_000), iso = an.toISOString().replace(/\.\d+Z$/, "Z");
  assert.match((await send({ below: `Date: ${an.toUTCString()}\r\n`, files: { "x.md": "---\ntitle: Later\ndate: 2099-01-01\n---\nx" } })).row, /Published/);
  assert.ok(blog.read("posts/later.md").includes(`\ndate: ${iso}\n`));
  assert.match((await send({ below: "Date: Fri, 01 Jan 2100 10:00:00 +0000\r\n", files: { "x.md": "# Clock ahead" } })).row, /Published/);
  assert.equal((await blog.get("/clock-ahead/")).status, 200);
  await blog.form("/admin/settings/email", {});
});
test("how often it looks is a choice in the panel", async () => {
  assert.match(await card(), /value="5" selected/);
  await blog.form("/admin/settings/email", { every: "120" });
  assert.match(await card(), /value="120" selected[\s\S]*Every 2 hours/);
  for (const every of ["7", "constructor", ""]) { await blog.form("/admin/settings/email", { every }); assert.match(await card(), /value="120" selected/); }
  const min = 60_000, at = 1e12, s = { checkedAt: String(at), every: "30", problem: "" };
  assert.ok(!isDue(s, at + 29 * min) && isDue(s, at + 30 * min) && isDue(s, at - min));
  assert.ok(isDue({ ...s, problem: "x" }, at + 5 * min) && !isDue({ ...s, problem: "x" }, at + 4 * min));
  assert.ok(isDue({ ...s, every: "" }, at + 5 * min) && isDue({ checkedAt: "", every: "", problem: "" }, at));
  assert.deepEqual([sentAt(5, 9, 10), sentAt(12, 9, 10), sentAt(0, 9, 10), sentAt(0, NaN, 10), sentAt(5, 99, 10)], [5, 9, 9, 10, 5]);
});
test("a changed .env counts at once", async () => {
  save({ GMAIL_APP_PASSWORD: "wrong" });
  await look();
  assert.match(await card(), /refused the address or password/);
  save({ GMAIL_ADDRESS: "", GMAIL_APP_PASSWORD: "" });
  const n = box.seen.length;
  box.deliver(email({ files: { "x.md": "# While it was off" } }));
  await look();
  assert.equal(box.seen.length, n);
  assert.match(await card(), /Off<\/span>/);
  save();
  await look();
  assert.ok(posts().includes("while-it-was-off.md"));
  // With a Resend key as well, the mailbox is left alone
  const m = box.seen.length;
  save({ RESEND_API_KEY: "re_x y" });
  assert.match(await card(), /Collected from Resend[\s\S]*isn't used, because there is a Resend key/);
  await look();
  assert.equal(box.seen.length, m);
});
test("nothing secret is in the log, and there are no unexpected errors", () => {
  for (const s of [secret, password]) assert.ok(!blog.log().includes(s));
  assert.doesNotMatch(blog.log(), /Error|Email posting:/);
});
test("the line of the mail server is read as mail servers write it", () => {
  const google = readResults("mx.google.com;       dkim=pass header.i=@example.org header.s=s1 header.b=abc;       spf=pass (google.com: domain of me@example.org designates 1.2.3.4 as permitted sender) smtp.mailfrom=me@example.org;       dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=example.org");
  assert.deepEqual([google.server, google.results.map((r) => `${r.method} ${r.result}`), google.results[2].props["header.from"]], ["mx.google.com", ["dkim pass", "spf pass", "dmarc pass"], "example.org"]);
  assert.equal(readResults("mx.example 1; none").server, "mx.example");
  assert.deepEqual(readResults("mx.example; (open dmarc=pass"), { server: "", results: [] });
});
test("only real pictures get a new address", () => {
  const code = "```md\n![a](a.png)\n```\n\n> ~~~\n> ![a](a.png)\n> ~~~\n\n`` ![a](a.png) ``\n";
  const { text, missing } = replacePictures(`${code}![a](<my dir/a.png>)\n![r][r] ![w](https://x.org/a.png)\n\n[r]: .\\pics\\a.png\n![b](b.png)`, (n) => (n === "a.png" ? "/new.png" : ""));
  assert.equal(text, `${code}![a](/new.png)\n![r][r] ![w](https://x.org/a.png)\n\n[r]: /new.png\n![b](b.png)`);
  assert.deepEqual(missing, ["b.png"]);
});
