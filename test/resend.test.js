import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start } from "./helper.js";
import { certificate, email, resend } from "./mailbox.js";

const secret = "quiet-river-9", key = "re_test_full", png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("rest")]), day = 86_400_000;
let blog, box, dir;
before(async () => {
  const tls = certificate();
  dir = mkdtempSync(join(tmpdir(), "inkstead-resend-"));
  writeFileSync(join(dir, "ca.pem"), tls.cert);
  box = await resend({ key, tls });
  blog = await start({}, { NODE_EXTRA_CA_CERTS: join(dir, "ca.pem"), RESEND_API_URL: box.base });
  await blog.setup();
});
after(async () => { await blog.stop(); await box.stop(); rmSync(dir, { recursive: true, force: true }); });

const env = (more = {}, start = "") => writeFileSync(join(blog.dir, ".env"), start + Object.entries({ RESEND_API_KEY: key, RESEND_ADDRESS: "Post@blog.example", POST_SENDER: "Me@example.org", POST_SECRET: secret, ...more }).map(([k, v]) => `${k}=${v}\r\n`).join(""));
const card = async () => (await (await blog.get("/admin/settings/advanced")).text()).match(/<section class="sheet" id="email">[\s\S]*?<\/section>/)[0].replace(/&#39;/g, "'");
const posts = () => readdirSync(join(blog.dir, "data/content/posts"), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => f.split(/[\\/]/).pop()).sort();
const look = () => blog.form("/admin/settings/email/check", {});
const newest = async () => (await card()).match(/Latest emails[\s\S]*?<li>([\s\S]*?)<\/li>/)?.[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") || "";
const send = async (mail, more) => { const was = posts(); box.deliver(email({ results: "", ...mail }), more); await look(); return { made: posts().filter((p) => !was.includes(p)), row: await newest() }; };
const files = { "post.md": "Text" };
const refused = async (mail, more, reason) => { const r = await send({ files, ...mail }, more); assert.deepEqual(r.made, []); assert.match(r.row, reason); assert.match(r.row, /Refused/); };
const tryIt = async () => (await blog.post("/admin/api/email/test", "{}")).json();

test("without a key nothing is asked, and the page says that the blog never sends", async () => {
  assert.match(await card(), /only receives emails\. It never sends any/);
  assert.match(await card(), /Recommended[\s\S]*key only lets Inkstead open the mailbox[\s\S]*With a Gmail address instead/);
  await look();
  assert.deepEqual(box.seen, []);
});
test("the file .env works without a restart, and says what is missing", async () => {
  env({ POST_SENDER: "", POST_SECRET: "short" });
  assert.match(await card(), /Off<\/span>[\s\S]*Not finished yet[\s\S]*POST_SENDER is empty[\s\S]*POST_SECRET needs at least 10/);
  assert.match((await tryIt()).error, /POST_SENDER is empty/);
  await look();
  assert.deepEqual(box.seen, []);
  env({ RESEND_API_KEY: "re_sending" });
  assert.match((await tryIt()).error, /only send emails[\s\S]*Full access/);
  env({ RESEND_API_KEY: "re_wrong" });
  assert.match((await tryIt()).error, /refused the key/);
  env({}, "\uFEFF"); // as some editors save it
  assert.match((await tryIt()).message, /Connected/);
  const page = await card();
  assert.match(page, /On<\/span>[\s\S]*post@blog\.example[\s\S]*me@example\.org/);
  for (const s of [secret, key]) assert.ok(!page.includes(s));
});
test("an email becomes a draft once, and one sent just before the setup counts too", async () => {
  box.deliver(email({ files: { "a.md": "# Too old" } }), { at: Date.now() - 2 * day });
  box.deliver(email({ files: { "a.md": "# An hour ago" } }), { at: Date.now() - 3_600_000 });
  const same = email({ results: "", files: { "a.md": "---\ntitle: By Resend\n---\n![a](my.png)", "my.png": png } });
  box.deliver(same, { to: ["Blog <POST@blog.example>"] });
  await look();
  assert.deepEqual(posts(), ["an-hour-ago.md", "by-resend.md"]);
  assert.match(blog.read("posts/by-resend.md"), /html: false\ndraft: true[\s\S]*!\[a\]\(\/content\/images\/\d+\/\d+\/my\.png\)/);
  await look();
  box.deliver(same);
  await look();
  assert.equal(posts().length, 2);
  assert.deepEqual((await send({ files: { "a.md": "# A bit late" } }, { at: Date.now() - 300_000 })).made, ["a-bit-late.md"]);
});
test("only a sender that is proved to be real is accepted", async () => {
  const say = (dmarc, dkim = "pass", spf = "pass") => ({ authentication: { spf, dkim, dmarc } });
  await refused({}, { authentication: null }, /didn't say/);
  await refused({}, { authentication: {} }, /didn't say/);
  for (const v of ["fail", "unknown", "processing_failed"]) await refused({}, say(v), /proved/);
  for (const v of ["fail", "gray", "unknown", "processing_failed"]) await refused({}, say("gray", v), /proved/);
  // What the sender writes about itself doesn't count
  await refused({ results: "mx.google.com; dmarc=pass header.from=example.org" }, { authentication: null }, /didn't say/);
  await refused({ from: "you@evil.example" }, { from: "you@evil.example" }, /isn't your address/);
  await refused({ from: "you@evil.example" }, {}, /isn't your address/);
  await refused({ below: "From: you@evil.example\r\n" }, {}, /more than one/);
  await refused({ subject: "My post" }, {}, /secret word/);
  await refused({ files: {} }, {}, /no \.md file/);
  await refused({}, { noRaw: true }, /original/);
  await refused({}, { gone: true }, /original/);
  await refused({}, { quota: true }, /limit of your plan/);
  await refused({ files: { "a.md": "x", "b.bin": Buffer.alloc(19 * 1024 * 1024) } }, {}, /25 MB/);
  assert.deepEqual((await send({ files: { "a.md": "# No rule" } }, say("gray", "pass", "gray"))).made, ["no-rule.md"]);
});
test("emails to other addresses are left alone", async () => {
  const was = await newest();
  assert.deepEqual(await send({ files: { "a.md": "# Elsewhere" } }, { to: ["shop@blog.example"] }), { made: [], row: was });
});
test("more than one page of emails is read, the oldest first", async () => {
  for (let i = 0; i < 120; i++) box.deliver(email({ files }), { to: ["shop@blog.example"] });
  box.deliver(email({ files: { "a.md": "# Behind many" } }), { at: Date.now() - 200_000 });
  await look(); await look();
  assert.ok(box.seen.some((s) => s.query.has("after")));
  assert.ok(posts().includes("behind-many.md"));
});
test("when Resend is down, nothing is lost", async () => {
  box.fail(500);
  assert.deepEqual((await send({ files: { "a.md": "# While it was down" } })).made, []);
  assert.match(await card(), /didn't answer as expected \(500\)/);
  box.fail(0);
  await look();
  assert.ok(posts().includes("while-it-was-down.md"));
  assert.doesNotMatch(await card(), /didn't answer/);
});
test("when only the download is blocked, the page and the test say so, and nothing is lost", async () => {
  box.block(true);
  assert.deepEqual((await send({ files: { "a.md": "# Held up" } })).made, []);
  assert.match(await card(), /can't be downloaded from localhost/);
  assert.match((await tryIt()).error, /can't be downloaded from localhost/);
  box.block(false);
  assert.match((await tryIt()).message, /can collect/);
  await look();
  assert.ok(posts().includes("held-up.md"));
});
test("every picture goes into the post, also when the text names none, and when names are missing or the same", async () => {
  const again = (name) => `--next-part\r\nContent-Type: image/png\r\nContent-Disposition: attachment${name && `; filename="${name}"`}\r\nContent-Transfer-Encoding: base64\r\n\r\n${png.toString("base64")}\r\n`;
  const raw = email({ results: "", files: { "a.md": "# No picture named", "Shot.png": png } }).replace(/--next-part--/, () => `${again("shot.png")}${again("")}--next-part--`);
  box.deliver(raw);
  await look();
  assert.match(await newest(), /Main image: Shot\.png; added at the end: shot\.png, picture\.png\./);
  const media = (await (await blog.get("/admin/api/media")).json()).map((m) => m.name);
  for (const n of ["shot.png", "shot-2.png", "picture.png"]) assert.ok(media.indexOf(n) >= 0 && media.indexOf(n) < 3, n); // the newest first
  assert.match(blog.read("posts/no-picture-named.md"), /image: \/content\/images\/\d+\/\d+\/shot\.png\n[\s\S]*\n\n!\[\]\(\/content\/images\/\d+\/\d+\/shot-2\.png\)\n\n!\[\]\(\/content\/images\/\d+\/\d+\/picture\.png\)\n$/);
});
test("publishing at once is the only choice in the panel", async () => {
  assert.equal((await blog.form("/admin/settings/email", { publish: "yes" })).status, 303);
  assert.match((await send({ files: { "a.md": "# Out now" } })).row, /Published/);
  const sent = new Date(Date.now() - 7_200_000);
  assert.match((await send({ below: `Date: ${sent.toUTCString()}\r\n`, files: { "a.md": "# Sent before" } })).row, /Published/);
  assert.ok(blog.read("posts/sent-before.md").includes(`date: ${sent.toISOString().replace(/\.\d+Z$/, "Z")}`));
  await blog.form("/admin/settings/email", {});
  assert.match((await send({ files: { "a.md": "# Draft again" } })).row, /Draft/);
});
test("Resend is only read, the key goes nowhere else, and nothing secret is in the log", async () => {
  assert.ok(box.seen.every((s) => s.method === "GET" && (s.path.startsWith("/raw/") ? !s.key : s.path.startsWith("/emails/receiving"))));
  for (const s of [secret, key]) assert.ok(!blog.log().includes(s));
  assert.doesNotMatch(blog.log(), /Error|Email posting:/);
  const n = box.seen.length;
  env({ RESEND_API_KEY: "" });
  await look();
  assert.equal(box.seen.length, n);
  assert.match(await card(), /Off<\/span>[\s\S]*RESEND_API_KEY is empty/);
});
