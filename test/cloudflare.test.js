import assert from "node:assert/strict";
import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import worker from "../cloudflare/email-worker.js";
import { start } from "./helper.js";
import { email } from "./mailbox.js";

const secret = "quiet-river-9", key = "k".repeat(20) + "0123456789abcdef", passed = "mx.cloudflare.net; dkim=pass header.d=example.org header.s=a header.b=x; dmarc=pass header.from=example.org policy.dmarc=none; spf=none smtp.helo=mail.example.org; spf=pass smtp.mailfrom=me@example.org; arc=none smtp.remote-ip=192.0.2.1";
let blog;
before(async () => { blog = await start(); await blog.setup(); });
after(() => blog.stop());

const env = (more = {}) => writeFileSync(join(blog.dir, ".env"), Object.entries({ CLOUDFLARE_EMAIL_KEY: key, POST_SENDER: "me@example.org", POST_SECRET: secret, ...more }).map(([k, v]) => `${k}=${v}\n`).join(""));
const card = async () => (await (await blog.get("/admin/settings/advanced")).text()).match(/<section class="sheet" id="email">[\s\S]*?<\/section>/)[0].replace(/&#39;/g, "'");
const posts = () => readdirSync(join(blog.dir, "data/content/posts"), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => f.split(/[\\/]/).pop()).sort();
const hand = (body, auth = `Bearer ${key}`) => fetch(`${blog.base}/api/email`, { method: "POST", body, headers: auth ? { authorization: auth } : {} });
const mail = (title, more = {}) => email({ results: passed, files: { "a.md": `# ${title}` }, ...more });

test("it is off without a key, and the key must be right", async () => {
  assert.equal((await hand(mail("Off"))).status, 404);
  env({ CLOUDFLARE_EMAIL_KEY: "too-short" });
  assert.equal((await hand(mail("Off"), "Bearer too-short")).status, 404);
  assert.match(await card(), /CLOUDFLARE_EMAIL_KEY needs at least 32/);
  env();
  for (const auth of ["", "Bearer ", "Bearer wrong", key, `Bearer ${key}x`]) assert.equal((await hand(mail("Wrong"), auth)).status, 401, auth);
  assert.deepEqual(posts(), []);
  const page = await card();
  assert.match(page, /On<\/span>[\s\S]*None has come yet[\s\S]*Handed over by Cloudflare[\s\S]*The address of your rule in Cloudflare/);
  assert.doesNotMatch(page, /Check now|Test connection|name="every"/);
  for (const s of [key, secret]) assert.ok(!page.includes(s));
});
test("an email becomes a post right away, and only once", async () => {
  const raw = mail("Through the tunnel");
  const answers = await Promise.all([hand(raw), hand(raw), hand(raw)]);
  assert.deepEqual(answers.map((r) => r.status), [202, 202, 202]);
  assert.deepEqual(posts(), ["through-the-tunnel.md"]);
  assert.match(await card(), /The last one came/);
  await blog.form("/admin/settings/email", { publish: "yes" });
  const sent = new Date(Date.now() - 7_200_000);
  await hand(mail("Out now", { below: `Date: ${sent.toUTCString()}\r\n` }));
  assert.ok(blog.read("posts/out-now.md").includes(`date: ${sent.toISOString().replace(/\.\d+Z$/, "Z")}`));
  assert.equal((await blog.get("/out-now/")).status, 200);
});
test("the same checks count as for every other email", async () => {
  const was = posts();
  const refused = async (more, reason) => { assert.equal((await hand(mail("No", more))).status, 202); assert.match(await card(), reason); assert.deepEqual(posts(), was); };
  await refused({ results: "" }, /didn't say whether the sender is real/);
  await refused({ results: "mx.google.com; dmarc=pass header.from=example.org" }, /didn't come from your mail server/);
  await refused({ results: "mx.cloudflare.net; spf=pass; dkim=pass header.d=example.org; dmarc=fail header.from=example.org", below: `Authentication-Results: ${passed}\r\n` }, /could not be proved/);
  await refused({ from: "you@evil.example" }, /This isn't your address/);
  await refused({ subject: "No word" }, /secret word/);
  assert.equal((await hand(Buffer.alloc(27 * 1024 * 1024))).status, 413);
});
test("the Worker hands over the whole email, and fails when the blog doesn't take it", async () => {
  const real = globalThis.fetch, asked = [];
  let answer;
  globalThis.fetch = (to, init) => { asked.push([String(to), init]); return answer ? Promise.resolve(answer) : real(String(to).replace("https://blog.example", blog.base), { ...init, duplex: "half" }); };
  const send = (title, more = {}) => worker.email({ raw: new Blob([mail(title)]).stream() }, { BLOG_URL: "https://blog.example/", EMAIL_KEY: key, ...more });
  try {
    await send("By the Worker");
    assert.ok(posts().includes("by-the-worker.md"));
    assert.equal(asked[0][0], "https://blog.example/api/email");
    assert.equal(asked[0][1].redirect, "manual");
    await assert.rejects(send("x", { EMAIL_KEY: "wrong" }), /401.*isn't the key/);
    await assert.rejects(send("x", { BLOG_URL: "http://blog.example" }), /https/);
    env({ CLOUDFLARE_EMAIL_KEY: "" });
    await assert.rejects(send("x"), /404.*off/);
    // A sign-in page or another website in between isn't the blog, even when it says that all is well
    for (const status of [200, 302, 403, 502, 530]) { answer = new Response(null, { status }); await assert.rejects(send("x"), new RegExp(status)); }
  } finally { globalThis.fetch = real; }
});
test("Resend keeps working beside it, and nothing secret is in the log", async () => {
  env({ RESEND_API_KEY: "re_x", RESEND_ADDRESS: "post@blog.example" });
  const page = await card();
  assert.match(page, /Cloudflare hands over new emails right away[\s\S]*Check now[\s\S]*Collected from Resend/);
  assert.equal((await hand(mail("Both"))).status, 202);
  assert.ok(posts().includes("both.md"));
  for (const s of [key, secret]) assert.ok(!blog.log().includes(s));
  assert.doesNotMatch(blog.log(), /Error|Email posting:/);
});
test("when the blog can't save the post, the email is sent again later and isn't lost", async () => {
  env();
  const images = join(blog.dir, "data/content/images"), raw = mail("Disk trouble", { files: { "a.md": "# Disk trouble", "p.png": Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("rest")]) } });
  renameSync(images, `${images}-away`);
  writeFileSync(images, "in the way");
  assert.equal((await hand(raw)).status, 500);
  assert.ok(!posts().includes("disk-trouble.md"));
  rmSync(images);
  renameSync(`${images}-away`, images);
  assert.equal((await hand(raw)).status, 202);
  assert.ok(posts().includes("disk-trouble.md") && existsSync(images));
});
