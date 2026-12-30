import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { zip } from "../src/zip.js";
import { password, start } from "./helper.js";

let blog;
beforeEach(async () => { blog = await start({ "posts/one.md": "---\ntitle: One\ndate: 2024-05-06T07:08:09Z\nmood: calm\n---\n\nFirst text\n", "images/2024/05/a.png": "picture", "files/note.txt": "note" }); await blog.setup(); });
afterEach(() => blog.stop());

const pack = async (files) => {
  const out = new PassThrough(), parts = [];
  out.on("data", (d) => parts.push(d));
  await zip(Object.entries(files).map(([name, text]) => ({ name, read: () => Buffer.from(text) })), out);
  return Buffer.concat(parts);
};
const backup = async () => Buffer.from(await (await blog.get("/admin/backup")).arrayBuffer());
const send = async (bytes) => { const r = await blog.post("/admin/api/restore", bytes); return { status: r.status, ...(await r.json()) }; };
const yes = (id) => blog.post(`/admin/api/restore/${id}`, "");
const names = (folder) => readdirSync(join(blog.dir, "data/content", folder), { recursive: true }).map((n) => n.replaceAll("\\", "/")).sort();
const files = (folder) => names(folder).filter((n) => n.endsWith(".md"));
const saved = async () => [...(await (await blog.get("/admin/settings/advanced")).text()).matchAll(/href="\/admin\/backups\/([^"]+)"/g)].map((m) => m[1]);

test("a backup brings the blog back, and the blog from before can be brought back too", async () => {
  const old = new Date("2025-03-04T05:06:08Z");
  utimesSync(blog.where("posts/one.md"), old, old);
  await blog.form("/admin/settings/general", { title: "First name" });
  const file = await backup();
  await blog.save("post", { title: "Two", body: "Second text", tags: [] });
  await blog.save("post", { title: "Thrown away", body: "x", tags: [] });
  await blog.post("/admin/posts/trash/thrown-away", "");
  blog.put("posts/one.md", "---\ntitle: One changed\n---\n\nOther\n");
  await blog.form("/admin/settings/general", { title: "Second name" });

  const found = await send(file);
  assert.deepEqual([found.status, found.title, found.posts, found.pages, found.media, found.now.posts], [200, "First name", 1, 0, 2, 2]);
  assert.match(blog.read("posts/one.md"), /One changed/); // looking changes nothing
  assert.equal((await yes(found.id)).status, 200);
  assert.deepEqual(files("posts"), ["2024/05/one.md"]);
  assert.match(blog.read("posts/one.md"), /mood: calm[\s\S]*First text/);
  assert.equal(statSync(blog.where("posts/one.md")).mtimeMs, old.getTime());
  assert.equal(blog.read("images/2024/05/a.png"), "picture");
  const home = await (await blog.get("/")).text();
  assert.match(home, /First name/);
  assert.doesNotMatch(home, /Two/);
  assert.equal((await blog.get("/admin")).status, 200); // still signed in
  assert.match(await (await blog.get("/admin/trash")).text(), /Thrown away/);
  assert.equal((await yes(found.id)).status, 404); // each file is used once

  const [before] = await saved();
  assert.equal((await blog.get(`/admin/backups/${before}`)).status, 200);
  assert.equal((await blog.form(`/admin/backups/${before}/restore`, {})).status, 303);
  assert.deepEqual(files("posts").map((n) => n.split("/").at(-1)).sort(), ["one.md", "two.md"]);
  assert.match(blog.read("posts/one.md"), /One changed/);
  assert.match(await (await blog.get("/")).text(), /Second name/);
  assert.equal((await saved()).length, 2);
  assert.deepEqual(readdirSync(join(blog.dir, "data/content")).filter((n) => /^\.(new|old)/.test(n)), []);
});
test("a backup from before the year and month folders still works", async () => {
  const found = await send(await pack({ "settings.json": JSON.stringify({ title: "Older" }), "content/posts/flat.md": "---\ntitle: Flat\ndate: 2023-11-30T23:30:00Z\n---\n\nx\n", "content/pages/p.md": "---\ntitle: P\n---\n\nx\n" }));
  assert.deepEqual([found.posts, found.pages], [1, 1]);
  assert.equal((await yes(found.id)).status, 200);
  assert.deepEqual([files("posts"), files("pages")], [["2023/11/flat.md"], ["p.md"]]);
  assert.equal((await blog.get("/flat/")).status, 200);
});
test("wrong, damaged and dangerous files change nothing", async () => {
  const settings = JSON.stringify({ title: "Bad" }), good = await backup(), before = blog.read("posts/one.md");
  const cut = good.subarray(0, good.length - 30);
  assert.equal((await send(Buffer.from("hello"))).status, 400);
  assert.equal((await send(Buffer.alloc(0))).status, 400);
  assert.match((await send(cut)).error, /damaged/);
  assert.match((await send(Buffer.from("hello"))).error, /isn't a backup/);
  assert.equal((await send(await pack({ "content/posts/x.md": "x" }))).status, 400); // no settings
  assert.equal((await send(await pack({ "settings.json": "{" }))).status, 400);
  assert.equal((await send(await pack({ "settings.json": JSON.stringify({ title: "Bad", accent: "red;}" }) }))).status, 400);
  for (const name of ["../evil.txt", "content/../../evil.txt", "content/posts/../../../evil.md", "/evil.txt", "C:/evil.txt", "content\\posts\\evil.md", "content/files/..\\..\\evil.txt", "content/files/a:b.txt", "content/files/con.txt", "data/inkstead.db"])
    assert.equal((await send(await pack({ "settings.json": settings, [name]: "evil" }))).status, 400, name);
  // One wrong byte inside a picture is noticed while unpacking, before anything is replaced.
  const broken = Buffer.from(good), at = broken.indexOf("images/2024/05/a.png") + "images/2024/05/a.png".length + 2;
  broken[at] ^= 0xff;
  const r = await send(broken);
  assert.equal(r.status, 200);
  assert.equal((await yes(r.id)).status, 400);
  assert.equal(blog.read("posts/one.md"), before);
  assert.deepEqual(await saved(), []);
  assert.ok(!existsSync(join(blog.dir, "evil.txt")) && !existsSync(join(blog.dir, "evil.md")));
  assert.deepEqual(readdirSync(join(blog.dir, "data/content")).filter((n) => /^\.(new|old)/.test(n)), []);
});
test("a restore needs the sign-in, and never loosens it", async () => {
  await blog.form("/admin/account/mfa/require", { required: "yes", current: password });
  const { cookie } = blog;
  blog.cookie = "";
  assert.equal((await blog.post("/admin/api/restore", "x")).status, 401);
  assert.equal((await blog.get("/admin/backups/inkstead-before-restore-1.zip")).status, 303);
  blog.cookie = cookie;
  assert.equal((await blog.post("/admin/api/restore", "x")).status, 403); // required, but not set up yet
});
test("whether two-step sign-in is required doesn't come from a backup", async () => {
  const found = await send(await pack({ "settings.json": JSON.stringify({ title: "New", requireMfa: "yes" }) }));
  assert.equal((await yes(found.id)).status, 200);
  assert.equal((await blog.get("/admin")).status, 200);
  assert.deepEqual(names("posts"), []);
  assert.equal((await blog.post("/admin/api/restore", "x", { origin: "https://evil.example" })).status, 403);
  for (const bad of ["inkstead.db", "..%2f..%2finkstead.db", "x.zip"]) assert.equal((await blog.get(`/admin/backups/${bad}`)).status, 404, bad);
});
test("no unexpected errors in the log", () => assert.doesNotMatch(blog.log(), /Error|\bat \//));
