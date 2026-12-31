import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, test } from "node:test";
import { start } from "./helper.js";

let blog;
const post = (title, more = "") => `---\ntitle: ${title}\ndate: 2025-01-02T03:04:05Z\n${more}---\n\nText.\n`;
beforeEach(async () => {
  blog = await start({ "posts/one.md": post("One"), "posts/two.md": post("Two"), "posts/closed.md": post("Closed", "commentsOff: true\n"), "posts/draft.md": post("Draft", "draft: true\n"), "pages/about.md": "---\ntitle: About\n---\nx" });
  await blog.setup();
});
afterEach(async () => { const log = blog.log(); await blog.stop(); assert.doesNotMatch(log, /Error|\bat \//); });

const from = (ip) => ({ "cf-connecting-ip": ip });
const say = (slug, form, ip = "203.0.113.1", more = {}) => blog.form(`/api/comment/${slug}`, form, { cookie: "", ...from(ip), ...more });
const mark = (n) => String(n).padStart(32, "a");
const like = async (slug, n, on = true, ip = "203.0.113.1") => { const r = await blog.post(`/api/like/${slug}`, JSON.stringify({ mark: mark(n), on }), { cookie: "", ...from(ip) }); return { status: r.status, ...(await r.json()) }; };
const page = async (path) => (await blog.get(path)).text();
const waiting = async () => [...(await page("/admin/comments?state=waiting")).matchAll(/comments\/(\d+)\/approve/g)].map((m) => m[1]);
const act = (id, action, form = {}) => blog.form(`/admin/comments/${id}/${action}`, form);

test("a comment appears only after it is approved, and never as HTML", async () => {
  const r = await say("one", { name: "Ann <b>", text: "Hello <script>alert(1)</script>\nsecond line" });
  assert.deepEqual([r.status, r.headers.get("location")], [303, "/one/?sent=1#comments"]);
  assert.match(await page("/one/?sent=1"), /Thank you!/);
  assert.doesNotMatch(await page("/one/"), /Ann/);
  assert.match(await page("/admin"), /1<span class="unseen"> waiting/);
  const [id] = await waiting();
  assert.equal((await act(id, "approve")).status, 303);
  const shown = await page("/one/");
  assert.match(shown, /Ann &lt;b&gt;/);
  assert.match(shown, /Hello &lt;script&gt;alert\(1\)&lt;\/script&gt;\nsecond line/);
  assert.match(shown, />1 comment</);
  assert.doesNotMatch(await page("/admin/comments?state=shown"), /<script>alert|Ann <b>/);
  await act(id, "reply", { text: "Thanks <i>Ann</i>" });
  assert.match(await page("/one/"), /<strong>Tester<\/strong> <em>Author<\/em>[\s\S]*Thanks &lt;i&gt;Ann/);
  assert.match(await page("/one/"), />2 comments</);
  await act(id, "hide");
  assert.doesNotMatch(await page("/one/"), /Ann|Thanks/);
  await act(id, "reply", { text: "Again" }); // an answer approves it too
  assert.match(await page("/one/"), /Again/);
  await act(id, "delete");
  assert.doesNotMatch(await page("/one/"), /Ann|Again/);
  assert.equal((await act(id, "approve")).status, 404);
});
test("what isn't accepted, with the text kept for another try", async () => {
  for (const form of [{ name: "", text: "x" }, { name: "A", text: " \u200b " }, { name: "A".repeat(61), text: "x" }, { name: "A", text: "x".repeat(3001) }, { name: "A", text: "http://a http://b http://c" }, { name: "https://spam.example", text: "x" }])
    assert.equal((await say("one", form)).status, 400, JSON.stringify(form).slice(0, 60));
  const r = await (await say("one", { name: "", text: "Do not \"lose\" </textarea>this" })).text();
  assert.match(r, /Please write your name/);
  assert.match(r, /Do not &quot;lose&quot; &lt;\/textarea&gt;this<\/textarea>/);
  assert.equal((await say("one", { name: "Bot", text: "Buy", website: "x" })).status, 303); // the trap
  assert.equal((await say("one", { name: "A", text: "x" }, undefined, { origin: "https://evil.example" })).status, 403);
  for (const slug of ["closed", "draft", "about", "nothing"]) assert.equal((await say(slug, { name: "A", text: "x" })).status, 404, slug);
  assert.deepEqual(await waiting(), []);
});
test("each visitor can send a few, and the same comment counts once", async () => {
  for (let n = 0; n < 2; n++) assert.equal((await say("one", { name: "A", text: "same" })).status, 303);
  assert.equal((await waiting()).length, 1);
  assert.deepEqual([(await say("one", { name: "A", text: "2" })).status, (await say("two", { name: "A", text: "3" })).status, (await say("two", { name: "A", text: "4" })).status], [303, 303, 429]);
  assert.equal((await say("two", { name: "B", text: "5" }, "203.0.113.2")).status, 303); // others aren't held up
  assert.equal((await waiting()).length, 4);
  const upTo = Math.max(...(await waiting()).map(Number));
  await say("two", { name: "C", text: "came later" }, "203.0.113.3");
  await blog.form("/admin/comments/clear", { upTo: upTo });
  assert.equal((await waiting()).length, 1);
});
test("likes: one for each browser, taken back, and limited for one place", async () => {
  assert.equal((await like("one", 1)).n, 1);
  assert.equal((await like("one", 1)).n, 1);
  assert.equal((await like("one", 2)).n, 2);
  assert.match(await page("/one/"), /<b>2<\/b> <span>likes/);
  assert.equal((await like("one", 1, false)).n, 1);
  assert.equal((await like("draft", 1)).status, 404);
  assert.equal((await like("about", 1)).status, 404);
  assert.equal((await blog.post("/api/like/one", JSON.stringify({ mark: "short" }))).status, 400);
  assert.equal((await blog.post("/api/like/one", JSON.stringify({ mark: mark(9) }), { origin: "https://evil.example" })).status, 403);
  let last;
  for (let n = 10; n < 21; n++) last = await like("two", n);
  assert.equal(last.status, 429);
  assert.equal((await like("two", 30, true, "203.0.113.9")).status, 200);
});
test("they can be switched off, and nothing is lost", async () => {
  await say("one", { name: "Ann", text: "Hi" });
  await act((await waiting())[0], "approve");
  await blog.form("/admin/settings/general", { comments: "no", likes: "no" });
  assert.doesNotMatch(await page("/one/"), /Ann|data-like|api\/comment/);
  assert.equal((await say("one", { name: "A", text: "x" })).status, 404);
  assert.equal((await like("one", 1)).status, 404);
  await blog.form("/admin/settings/general", { comments: "yes", likes: "yes" });
  assert.match(await page("/one/"), /Ann/);
  assert.match(await page("/closed/"), /data-like/);
  assert.doesNotMatch(await page("/closed/"), /api\/comment/);
  assert.doesNotMatch(await page("/about/"), /data-like|api\/comment/);
});
test("they follow their post to another address, into the trash and back", async () => {
  await say("one", { name: "Ann", text: "Hi" });
  await act((await waiting())[0], "approve");
  await like("one", 1);
  const hash = (await page("/admin/posts/edit/one")).match(/"hash":"([^"]+)"/)[1];
  const r = await blog.save("post", { oldSlug: "one", slug: "uno", hash, title: "One", body: "Text.", tags: [], date: "2025-01-02T03:04:05Z", draft: false });
  assert.equal(r.status, 200);
  assert.match(await page("/uno/"), /Ann[\s\S]*/);
  assert.match(await page("/uno/"), /<b>1<\/b>/);
  await blog.post("/admin/posts/trash/uno", "");
  assert.doesNotMatch(await page("/admin/comments?state=shown"), /Ann/);
  await blog.save("post", { slug: "uno", title: "New one", body: "x", tags: [], draft: false });
  assert.doesNotMatch(await page("/uno/"), /Ann/); // another post with the same address starts empty
  await blog.post("/admin/posts/trash/uno", "");
  const ids = [...(await page("/admin/trash")).matchAll(/trash\/restore\/(\d+)/g)].map((m) => Number(m[1]));
  await blog.post(`/admin/trash/restore/${Math.min(...ids)}`, "");
  assert.match(await page("/uno/"), /Ann/);
  assert.match(await page("/uno/"), /<b>1<\/b>/);
});
test("a backup holds them, and an older one leaves those of now", async () => {
  await say("one", { name: "Ann", text: "Hi" });
  const [id] = await waiting();
  await act(id, "reply", { text: "Hello Ann" });
  await like("one", 1);
  const zip = Buffer.from(await (await blog.get("/admin/backup")).arrayBuffer());
  await act(id, "delete");
  await like("one", 1, false);
  await say("two", { name: "Bob", text: "Later" }, "203.0.113.5");
  const restore = async (bytes) => { const f = await (await blog.post("/admin/api/restore", bytes)).json(); return (await blog.post(`/admin/api/restore/${f.id}`, "")).status; };
  assert.equal(await restore(zip), 200);
  assert.match(await page("/one/"), /Ann[\s\S]*Hello Ann/);
  assert.match(await page("/one/"), /<b>1<\/b>/);
  assert.deepEqual(await waiting(), []);
  // The same file without the comments, as an older version made it: only the name in it is changed
  const old = Buffer.from(zip.toString("latin1").replaceAll("content/comments/comments.json", "content/commentz/comments.json"), "latin1");
  await say("two", { name: "Bob", text: "Much later" }, "203.0.113.5");
  assert.equal(await restore(old), 200);
  assert.equal((await waiting()).length, 1);
  assert.match(await page("/one/"), /Hello Ann/);
  const size = zip.readUInt32LE(18), start = 30 + zip.readUInt16LE(26);
  assert.doesNotMatch(inflateRawSync(zip.subarray(start, start + size)).toString(), /203\.0\.113/);
});
test("only the owner gets to the comments page", async () => {
  await say("one", { name: "Ann", text: "Hi" });
  const [id] = await waiting(), { cookie } = blog;
  blog.cookie = "";
  assert.equal((await blog.get("/admin/comments")).status, 303);
  assert.equal((await act(id, "approve")).headers.get("location"), "/admin/login?next=%2Fadmin");
  blog.cookie = cookie;
  assert.equal((await blog.form(`/admin/comments/${id}/approve`, {}, { origin: "https://evil.example" })).status, 403);
  assert.doesNotMatch(await page("/one/"), /Ann/);
});
