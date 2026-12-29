import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { start } from "./helper.js";

let blog;
before(async () => { blog = await start({ "posts/old.md": "---\ntitle: Old\ndate: 2024-05-06T07:08:09Z # keep me\ntags: [Linux, Tips]\nmood: calm\n---\n\nOld text\n" }); await blog.setup(); });
after(() => blog.stop());

test("draft, publish, edit, rename and restore a version", async () => {
  let r = await blog.save("post", { title: "Héllo, Wörld!", body: "One", tags: ["Linux"], draft: true });
  assert.equal(r.slug, "hello-world");
  assert.doesNotMatch(blog.read("posts/hello-world.md"), /^date:/m);
  assert.equal((await blog.get("/hello-world/")).status, 404);
  assert.equal((await blog.get("/admin/posts/view/hello-world")).status, 200);
  assert.equal((await blog.get("/admin/posts/edit/hello-world")).status, 200);
  r = await blog.save("post", { oldSlug: r.slug, slug: r.slug, hash: r.hash, title: "Hello", body: "Two </script><b>", draft: false });
  assert.equal(r.live, true);
  assert.match(await (await blog.get("/hello-world/")).text(), /Two/);
  assert.doesNotMatch((await (await blog.get("/admin/posts/edit/hello-world")).text()).match(/id="start">(.*?)<\/script>/)[1], /</);
  r = await blog.save("post", { oldSlug: r.slug, slug: "New Name", hash: r.hash, title: "Hello", body: "Three", draft: false });
  assert.equal(r.slug, "new-name");
  const moved = await blog.get("/hello-world/");
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get("location"), "/new-name/");
  assert.ok(!existsSync(join(blog.dir, "content/posts/hello-world.md")));
  const list = await (await blog.get("/admin/api/versions/post/new-name")).json();
  assert.equal(list.length, 3);
  assert.equal((await (await blog.get(`/admin/api/version/${list.at(-1).id}`)).json()).body.trim(), "One");
});
test("saving keeps what was written by hand at the top of the file", async () => {
  const page = await (await blog.get("/admin/posts/edit/old")).text();
  const s = JSON.parse(page.match(/id="start">(.*?)<\/script>/)[1]);
  const r = await blog.save("post", { ...s, date: new Date(s.date).toISOString(), oldSlug: "old", body: "New text" });
  assert.equal(r.status, 200);
  const file = blog.read("posts/old.md");
  assert.match(file, /mood: calm/);
  assert.match(file, /2024-05-06T07:08:09Z # keep me/);
  assert.match(file, /New text/);
});
test("a change made elsewhere is not overwritten unless asked", async () => {
  const r = await blog.save("post", { title: "Shared", body: "a", draft: true });
  blog.put("posts/shared.md", "---\ntitle: Shared\ndraft: true\n---\n\nedited by hand\n");
  const again = { oldSlug: "shared", slug: "shared", hash: r.hash, title: "Shared", body: "b", draft: true };
  const refused = await blog.save("post", again);
  assert.equal(refused.status, 409);
  assert.equal(refused.code, "changed");
  assert.match(blog.read("posts/shared.md"), /edited by hand/);
  assert.equal((await blog.save("post", { ...again, overwrite: true })).status, 200);
});
test("bad addresses and names are refused or made safe", async () => {
  for (const slug of ["admin", "search", "con"]) assert.equal((await blog.save("post", { title: "x", slug })).status, 400, slug);
  assert.equal((await blog.save("page", { title: "Old", slug: "old" })).status, 409);
  assert.equal((await blog.save("post", { title: "x", slug: "../../escape", draft: true })).slug, "escape");
  assert.equal((await blog.save("post", { title: "x", oldSlug: "../../package", slug: "y" })).status, 409);
  assert.equal((await blog.save("constructor", { title: "x" }).catch(() => ({ status: 405 }))).status, 405);
  assert.equal((await blog.post("/admin/api/save/post", "not json")).status, 400);
});
test("uploads never overwrite, and images are found by the picker", async () => {
  const up = async (name, body = "x") => (await blog.post(`/admin/api/upload?name=${encodeURIComponent(name)}`, body)).json();
  const a = await up("My Photo.PNG"), b = await up("My Photo.PNG");
  assert.match(a.url, /^\/content\/images\/\d{4}\/\d{2}\/my-photo\.png$/);
  assert.match(b.url, /my-photo-2\.png$/);
  assert.match((await up("../../evil.js")).url, /^\/content\/files\/\d{4}\/\d{2}\/evil\.js$/);
  assert.equal((await blog.get(a.url)).headers.get("content-type"), "image/png");
  assert.equal((await (await blog.get("/admin/api/media")).json()).length, 3);
  assert.equal((await blog.form("/admin/media/trash", { url: "/content/images/../posts/old.md" })).status, 404);
  assert.equal((await blog.form("/admin/media/trash", { url: a.url })).status, 303);
  assert.equal((await blog.get(a.url)).status, 404);
});
test("tags can be renamed, merged and removed", async () => {
  await blog.form("/admin/tags", { tag: "Tips", name: "Linux", action: "rename" });
  assert.match(blog.read("posts/old.md"), /tags: \[ ?Linux ?\]/);
  await blog.form("/admin/tags", { tag: "Linux", action: "remove" });
  assert.doesNotMatch(blog.read("posts/old.md"), /tags:/);
});
test("trash and restore", async () => {
  await blog.save("page", { title: "Gone", body: "bye" });
  await blog.form("/admin/pages/trash/gone", {});
  assert.equal((await blog.get("/gone/")).status, 404);
  const id = (await (await blog.get("/admin/trash")).text()).match(/restore\/(\d+)/)[1];
  await blog.form(`/admin/trash/restore/${id}`, {});
  assert.equal((await blog.get("/gone/")).status, 200);
});
test("settings are checked, saved and used", async () => {
  assert.equal((await blog.form("/admin/settings", { title: "" })).status, 400);
  assert.equal((await blog.form("/admin/settings", { menu: "Bad | javascript:alert(1)" })).status, 400);
  assert.equal((await blog.form("/admin/settings", { title: "Renamed & co", url: "https://example.org/x/", customCss: "body{}" })).status, 303);
  const home = await (await blog.get("/")).text();
  assert.match(home, /Renamed &amp; co/);
  assert.match(home, /https:\/\/example\.org\//);
  assert.equal(await (await blog.get("/custom.css")).text(), "body{}");
});
test("backup is a zip and holds no sign-in data", async () => {
  const res = await blog.get("/admin/backup");
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString("latin1"), "PK\x03\x04");
  const names = bytes.toString("latin1");
  assert.match(names, /content\/posts\/old\.md/);
  assert.match(names, /settings\.json/);
  assert.doesNotMatch(names, /anotes\.db|setup-code/);
});
test("no unexpected errors in the log", () => assert.doesNotMatch(blog.log(), /Error/));
