import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Script } from "node:vm";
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
  assert.ok(!existsSync(blog.where("posts/hello-world.md")));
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
  assert.equal((await (await blog.get("/admin/api/media")).json()).filter((f) => f.url.startsWith("/content/")).length, 3);
  assert.equal((await blog.form("/admin/media/trash", { url: "/content/images/../posts/old.md" })).status, 404);
  assert.equal((await blog.form("/admin/media/trash", { url: a.url })).status, 303);
  assert.equal((await blog.get(a.url)).status, 404);
});
test("tags can be renamed, merged and removed", async () => {
  await blog.form("/admin/tags/tips", { name: "Linux", description: "All about penguins" });
  assert.match(blog.read("posts/old.md"), /tags: \[ ?Linux ?\]/);
  assert.match(await (await blog.get("/tag/linux/")).text(), /All about penguins/);
  assert.equal((await blog.form("/admin/tags/linux", { name: "Linux", image: "javascript:x" })).status, 400);
  await blog.form("/admin/tags/linux", { action: "remove" });
  assert.doesNotMatch(blog.read("posts/old.md"), /tags:/);
});
test("tags can be added and deleted, and posts left without one are listed as untagged", async () => {
  const text = async (path) => (await blog.get(path)).text();
  await blog.save("post", { title: "Only one", body: "x", tags: ["Solo"], draft: false });
  await blog.save("post", { title: "Has two", body: "x", tags: ["Solo", "Other"], draft: false });
  assert.equal((await blog.form("/admin/tags", { name: "Fresh idea" })).status, 303);
  assert.match(await text("/admin/tags"), /tags\/fresh-idea"[\s\S]*?>0 posts</);
  assert.match(await text("/admin/posts/new"), />Fresh idea<\/button>/);
  assert.equal((await blog.get("/tag/fresh-idea/")).status, 404); // nothing to read there yet
  for (const name of ["fresh IDEA", "", "a, b", "Untagged", "!?"]) assert.equal((await blog.form("/admin/tags", { name })).status, 400, name);
  assert.match(await text("/admin/tags"), /Delete the tag Solo\? It is taken off 2 posts\. No post is deleted\. 1 of them, without another tag, will be listed as Untagged/);
  assert.match((await blog.form("/admin/tags/solo", { action: "remove" })).headers.get("location"), /^\/admin\/tags\?done=tag-deleted&undo=\d+$/);
  await blog.form("/admin/tags/fresh-idea", { action: "remove" });
  const page = await text("/admin/tags");
  assert.doesNotMatch(page, /tags\/solo|fresh-idea/);
  assert.match(page, /Untagged/);
  const list = await text("/admin/posts?tag=-");
  assert.match(list, /Only one/);
  assert.doesNotMatch(list, /Has two/);
  assert.match(blog.read("posts/has-two.md"), /tags: \[ ?Other ?\]/);
  assert.equal((await blog.get("/only-one/")).status, 200);
});
test("everything deleted can be restored at once, from the message or the trash", async () => {
  const text = async (path) => (await blog.get(path)).text();
  const undoIn = (res) => res.headers.get("location").match(/undo=([\d-]+)/)[1];
  await blog.save("page", { title: "Page a", body: "x", draft: false });
  await blog.save("post", { title: "Post a", body: "x", tags: ["First", "Second", "Third"], draft: false, date: "2020-01-02T03:04:05.000Z" });
  await blog.save("post", { title: "Post b", body: "x", tags: ["Second"], draft: false });
  assert.match(await text("/admin/pages"), /formaction="\/admin\/pages\/trash\/page-a"/);

  let res = await blog.form("/admin/pages/trash/page-a", { slug: "post-a", action: "", value: "" });
  assert.equal((await blog.get("/page-a/")).status, 404);
  assert.match(await text(res.headers.get("location")), /trash\/restore\/\d+"><input type="hidden" name="back" value="\/admin\/pages">/);
  res = await blog.form(`/admin/trash/restore/${undoIn(res)}`, { back: "/admin/pages" });
  assert.equal(res.headers.get("location"), "/admin/pages?done=restored");
  assert.equal((await blog.get("/page-a/")).status, 200);

  res = await blog.post("/admin/posts/bulk", new URLSearchParams([["slug", "post-a"], ["slug", "post-b"], ["action", "trash"]]));
  assert.equal((await blog.get("/post-a/")).status, 404);
  await blog.form(`/admin/trash/restore/${undoIn(res)}`, {});
  for (const p of ["/post-a/", "/post-b/"]) assert.equal((await blog.get(p)).status, 200);

  const before = blog.read("posts/post-a.md");
  await blog.form("/admin/tags/second", { name: "Second", description: "Kept words" });
  res = await blog.form("/admin/tags/second", { action: "remove" });
  assert.match(blog.read("posts/post-a.md"), /tags: \[ ?First, Third ?\]/);
  assert.match(await text("/admin/trash"), /Tag, was on 2 posts/);
  await blog.form(`/admin/trash/restore/${undoIn(res)}`, { back: "/admin/tags" });
  assert.equal(blog.read("posts/post-a.md"), before);
  assert.match(await text("/tag/second/"), /Kept words/);
  await blog.form("/admin/tags/second", { action: "remove" });
  const id = (await text("/admin/trash")).match(/delete\/(\d+)/)[1];
  assert.equal((await blog.form(`/admin/trash/delete/${id}`, {})).status, 303);
  assert.equal((await blog.form(`/admin/trash/restore/${id}`, {})).status, 404);
  assert.equal((await blog.form("/admin/trash/restore/999", { back: "//evil.example" })).status, 404);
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
  assert.equal((await blog.form("/admin/settings/general", { title: "" })).status, 400);
  assert.equal((await blog.form("/admin/settings/site", { menu: "Bad | javascript:alert(1)" })).status, 400);
  assert.equal((await blog.form("/admin/settings/general", { title: "Renamed & co", url: "https://example.org/x/", tagInfo: "broken" })).status, 303);
  const away = { origin: "https://example.org" }; // the web address just changed
  assert.equal((await blog.form("/admin/settings/design", { customCss: "body{}", accent: "#0b6bcb", home: "cards", announcement: "See [this](/x/)" }, away)).status, 303);
  assert.equal((await blog.form("/admin/settings/design", { accent: "red;}" }, away)).status, 400);
  const home = await (await blog.get("/")).text();
  assert.match(home, /See <a href="\/x\/">this/);
  assert.match(home, /Renamed &amp; co/);
  assert.match(home, /https:\/\/example\.org\//);
  assert.equal((await blog.form("/admin/settings/general", { url: "https://inkstead.alfazen.org" }, away)).status, 303);
  assert.match(await (await blog.get("/custom.css")).text(), /--accent: light-dark\(#0b6bcb.*\nbody\{\}$/);
});
test("the author is the name chosen at setup, until another one is set", async () => {
  const text = async (path) => (await blog.get(path)).text();
  assert.match(await text("/old/"), /by <a href="\/author\/tester\/">Tester<\/a>/);
  assert.match(await text("/old/"), /"name":"Tester"/);
  assert.match(await text("/feed.xml"), /<dc:creator>Tester</);
  assert.equal((await blog.get("/author/tester/")).status, 200);
  await blog.post("/admin/api/profile", JSON.stringify({ authorName: "Someone Else", authorSlug: "" }));
  assert.match(await text("/old/"), /by <a href="\/author\/someone-else\/">Someone Else<\/a>/);
  await blog.post("/admin/api/profile", JSON.stringify({ authorName: "", authorSlug: "" }));
  assert.match(await text("/old/"), />Tester<\/a>/);
});
test("the icon colour can be changed", async () => {
  const text = async (path) => (await blog.get(path)).text();
  const png = async () => Buffer.from(await (await blog.get("/icon-180.png")).arrayBuffer());
  assert.match(await text("/icon.svg"), /#1d5bb0/);
  const before = await png();
  assert.equal((await blog.form("/admin/settings/design", { iconColor: "blue" })).status, 400);
  assert.equal((await blog.form("/admin/settings/design", { iconColor: "#0a7a4b" })).status, 303);
  assert.match(await text("/icon.svg"), /fill:#0a7a4b/);
  assert.match(await text("/custom.css"), /--icon: light-dark\(#0a7a4b, #/);
  assert.match(await text("/"), /custom\.css/);
  const after = await png(), at = after.indexOf("PLTE") + 4;
  assert.equal(after.subarray(at, at + 3).toString("hex"), "0a7a4b");
  assert.equal(after.length, before.length);
  await blog.form("/admin/settings/design", { iconColor: "" });
  assert.deepEqual(await png(), before);
});
test("the home page can have a hero, and only the home page", async () => {
  const text = async (path) => (await blog.get(path)).text();
  assert.doesNotMatch(await text("/"), /class="hero"/);
  assert.equal((await blog.form("/admin/settings/design", { heroImage: "javascript:x" })).status, 400);
  await blog.form("/admin/settings/design", { heroImage: "/content/images/wide.jpg", heroText: "" });
  assert.match(await text("/"), /class="hero">[\s\S]*src="\/content\/images\/wide\.jpg"[\s\S]*<h1>Thoughts/);
  assert.equal((await text("/")).match(/<h1/g).length, 1);
  assert.doesNotMatch(await text("/old/"), /class="hero"/);
  await blog.form("/admin/settings/design", { heroText: "Hello there" });
  assert.match(await text("/"), /<h1>Hello there<\/h1>/);
  await blog.form("/admin/settings/design", { heroImage: "", heroText: "" });
  assert.match(await text("/"), /<h1 class="intro">/);
});
test("the footer text, menu and social links can be changed", async () => {
  const save = (group, form) => blog.form(`/admin/settings/${group}`, form);
  assert.equal((await save("general", { socialLinks: "Bad | javascript:alert(1)" })).status, 400);
  assert.equal((await save("site", { footerMenu: "Terms | /terms/" })).status, 303);
  assert.equal((await save("general", { socialLinks: "Email | mailto:me@example.org\nX | https://x.com/me" })).status, 303);
  assert.equal((await save("design", { footer: "© {year} Me & co, [more](/more/)" })).status, 303);
  const footer = (await (await blog.get("/")).text()).match(/<footer[\s\S]*<\/footer>/)[0];
  assert.match(footer, /href="\/terms\/">Terms/);
  assert.ok(footer.includes(`© ${new Date().getUTCFullYear()} Me &amp; co, <a href="/more/">more</a>`), footer);
  assert.match(footer, /href="mailto:me@example\.org"[^>]*aria-label="Email"/);
  assert.match(footer, /href="https:\/\/x\.com\/me" target="_blank" rel="me noopener"/); // a new window
  assert.doesNotMatch(footer, /href="mailto:[^>]*target/); // the mail program is one already
  await save("site", { footerMenu: "RSS | /follow/" });
  await save("general", { socialLinks: "" });
  await save("design", { footer: "" });
});
test("backup is a zip and holds no sign-in data", async () => {
  const res = await blog.get("/admin/backup");
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString("latin1"), "PK\x03\x04");
  const names = bytes.toString("latin1");
  assert.match(names, /content\/posts\/2024\/05\/old\.md/);
  assert.match(names, /settings\.json/);
  assert.doesNotMatch(names, /inkstead\.db|setup-code/);
});
test("extra details of a post are kept in its file and used on the page", async () => {
  const extra = { featured: true, seoTitle: "Better title", seoDescription: "Found by search", canonical: "https://example.com/first", imageCaption: "A cat", image: "/content/images/cat.png" };
  const r = await blog.save("post", { title: "Detailed", body: "Text", draft: false, ...extra });
  const file = blog.read("posts/detailed.md");
  for (const line of ["featured: true", "seoTitle: Better title", "canonical: https://example.com/first", "imageCaption: A cat"]) assert.ok(file.includes(line), line);
  const html = await (await blog.get("/detailed/")).text();
  assert.match(html, /<title>Better title<\/title>/);
  assert.match(html, /rel="canonical" href="https:\/\/example\.com\/first"/);
  assert.match(html, /content="Found by search"/);
  assert.match(html, /<figcaption>A cat/);
  assert.match(html, /application\/ld\+json/);
  assert.match(await (await blog.get("/")).text(), /Featured/);
  // An older client that doesn't know the new lines leaves them alone.
  await blog.save("post", { oldSlug: "detailed", slug: "detailed", hash: r.hash, title: "Detailed", body: "Text 2", draft: false });
  assert.match(blog.read("posts/detailed.md"), /featured: true/);
  assert.equal((await blog.save("post", { title: "x", canonical: "javascript:alert(1)" })).status, 400);
});
test("drafts saved by themselves follow the title and share one version", async () => {
  let r = await blog.save("post", { title: "My id", slug: "", body: "a", draft: true, auto: true });
  assert.equal(r.slug, "my-id");
  r = await blog.save("post", { title: "My idea", slug: "", oldSlug: r.slug, hash: r.hash, body: "ab", draft: true, auto: true });
  assert.equal(r.slug, "my-idea");
  r = await blog.save("post", { title: "My idea", slug: "", oldSlug: r.slug, hash: r.hash, body: "abc", draft: true, auto: true });
  assert.ok(!existsSync(blog.where("posts/my-id.md")));
  assert.equal((await (await blog.get("/admin/api/versions/post/my-idea")).json()).length, 1);
  assert.equal((await blog.save("post", { title: "My idea", slug: "", body: "other", draft: true })).slug, "my-idea-2");
  assert.equal((await blog.save("page", { title: "Search", slug: "", body: "x", draft: true })).slug, "search-2");
});
test("several posts at once", async () => {
  for (const title of ["Bulk 1", "Bulk 2"]) await blog.save("post", { title, body: "x", draft: true });
  blog.put("posts/bulk-3.md", "---\ntitle: Bulk 3\nmood: odd\ndraft: true\n---\n\nx\n");
  const act = (action, value = "") => blog.post("/admin/posts/bulk", new URLSearchParams([["slug", "bulk-1"], ["slug", "bulk-2"], ["slug", "bulk-3"], ["action", action], ["value", value], ["here", "?status=draft"]]));
  const done = await act("publish");
  assert.equal(done.headers.get("location"), "/admin/posts?status=draft&done=bulk");
  for (const n of [1, 2, 3]) assert.equal((await blog.get(`/bulk-${n}/`)).status, 200);
  await act("tag", "Group");
  await act("feature");
  assert.match(blog.read("posts/bulk-3.md"), /mood: odd[\s\S]*tags: \[Group\][\s\S]*featured: true/);
  await act("duplicate");
  const copy = blog.read("posts/bulk-3-copy.md");
  assert.match(copy, /mood: odd/);
  assert.match(copy, /draft: true/);
  assert.doesNotMatch(copy, /featured|date:/);
  await act("trash");
  assert.equal((await blog.get("/bulk-1/")).status, 404);
  assert.equal((await act("constructor")).status, 400);
});
test("preview shows unsaved text without changing anything", async () => {
  const r = await (await blog.post("/admin/api/preview/post", JSON.stringify({ title: "Only a <try>", body: "**bold**", tags: ["A"], date: "" }))).json();
  assert.match(r.html, /Only a &lt;try&gt;/);
  assert.match(r.html, /<strong>bold<\/strong>/);
  assert.equal((await blog.get("/preview/")).status, 404);
});
test("views are counted for people, not for bots", async () => {
  await blog.save("post", { title: "Counted", body: "x" });
  const person = { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Firefox/140.0" };
  await blog.get("/counted/", person); await blog.get("/counted/", person);
  await blog.get("/counted/", { "user-agent": "Googlebot/2.1" });
  await blog.get("/counted/", { ...person, "sec-purpose": "prefetch" });
  await blog.form("/admin/settings/general", { countViews: "no" });
  await blog.get("/counted/", person);
  await blog.form("/admin/settings/general", { countViews: "yes" });
  assert.match(await (await blog.get("/admin/posts?q=counted")).text(), /2<span class="unseen"> views/);
  assert.match(await (await blog.get("/admin")).text(), /Top posts and pages in the last 30 days[\s\S]*Counted<\/a>[\s\S]*?>2<span class="unseen"> views/);
});
test("added code loosens the rules for public pages only", async () => {
  const csp = async (path) => (await blog.get(path)).headers.get("content-security-policy");
  assert.doesNotMatch(await csp("/"), /script-src[^;]*unsafe-inline/);
  await blog.form("/admin/settings/advanced", { codeHead: "<script>1</script>" });
  assert.match(await (await blog.get("/")).text(), /<script>1<\/script>/);
  assert.match(await csp("/"), /script-src[^;]*unsafe-inline/);
  assert.doesNotMatch(await csp("/admin"), /script-src[^;]*unsafe-inline/);
});
test("every admin page opens, and asks for a sign-in", async () => {
  await blog.save("post", { title: "Tagged", body: "x", tags: ["Topic"] });
  const pages = ["", "/posts", "/posts?sort=views&featured=yes", "/pages", "/posts/new", "/pages/new", "/tags", "/tags/topic", "/members", "/media", "?days=365", "?days=x", "/trash", "/account", ...["general", "site", "design", "advanced"].map((g) => `/settings/${g}`)];
  for (const p of pages) assert.equal((await blog.get(`/admin${p}`)).status, 200, p);
  for (const p of [...pages, "/backup"]) assert.equal((await blog.get(`/admin${p}`, { cookie: "" })).status, 303, p);
  for (const p of ["find", "media", "versions/post/tagged"]) assert.equal((await blog.get(`/admin/api/${p}`, { cookie: "" })).status, 401, p);
  assert.equal((await blog.post("/admin/api/preview/post", "{}", { cookie: "" })).status, 401);
  assert.equal((await blog.post("/admin/posts/bulk", "", { origin: "https://evil.example" })).status, 403);
  assert.ok((await (await blog.get("/admin/api/find?q=topic")).json()).some((f) => f.note === "tag"));
});
test("long titles in any script get an address that fits a file name", async () => {
  for (const title of ["漢".repeat(150), `${"a".repeat(99)}𠀀x`, "𠀀".repeat(120)]) {
    const e = await blog.save("post", { title, body: "x", draft: true });
    assert.equal(e.status, 200);
    assert.ok(Buffer.byteLength(e.slug) <= 200 && e.slug.isWellFormed() && !e.slug.includes("\ufffd"), e.slug);
    assert.equal((await blog.get(`/admin/posts/edit/${encodeURIComponent(e.slug)}`)).status, 200);
  }
  const { url } = await (await blog.post(`/admin/api/upload?name=${encodeURIComponent(`${"漢".repeat(200)}.${"x".repeat(300)}`)}`, "x")).json();
  assert.ok(Buffer.byteLength(decodeURIComponent(url.split("/").pop())) <= 221);
  assert.equal((await blog.post("/admin/api/render", JSON.stringify({ body: "# half a letter \ud83d" }))).status, 200);
});
test("no unexpected errors in the log", () => assert.doesNotMatch(blog.log(), /Error/));
test("the design preview shows choices without saving them", async () => {
  const see = (what, settings) => blog.post("/admin/api/preview/design", JSON.stringify({ what, settings }));
  const { html } = await (await see("home", { headerName: "Not saved yet", accent: "#aa0011", customCss: "b{}</style><i>", title: "Other", home: "cards" })).json();
  assert.match(html, /Not saved yet/);
  assert.match(html, /--accent: light-dark\(#aa0011/);
  assert.doesNotMatch(html, /<\/style><i>/);
  assert.doesNotMatch(html, /Other/); // only what belongs to the design
  const home = await (await blog.get("/", {})).text();
  assert.doesNotMatch(home, /Not saved yet/);
  assert.equal((await see("home", { accent: "red;}" })).status, 400);
  assert.doesNotMatch(await (await blog.get("/")).text(), /Not saved yet/);
  assert.match((await (await see("post", {})).json()).html, /class="prose"/);
});
test("media is sorted into groups, and a file can be moved without changing its address", async () => {
  const up = async (name, body = "0123456789") => (await blog.post(`/admin/api/upload?name=${encodeURIComponent(name)}`, body)).json();
  const group = async (url) => (await (await blog.get("/admin/api/media")).json()).find((f) => f.url === url)?.group;
  const [logo, photo, silicon, clip, tool, face, ...papers] = await Promise.all(["My logo 2.png", "Photo.jpg", "silicon.png", "Clip.MP4", "tool.cmd", "face.png", "a.docx", "b.XLSX", "c.pptx", "d.pdf", "e.md"].map((n) => up(n)));
  assert.deepEqual(await Promise.all([logo, photo, silicon, clip, tool, face].map((f) => group(f.url))), ["system", "posts", "posts", "video", "other", "posts"]);
  for (const f of papers) assert.equal(await group(f.url), "documents", f.url);
  await blog.post("/admin/api/profile", JSON.stringify({ authorImage: face.url }));
  assert.equal(await group(face.url), "system"); // the blog itself shows it
  assert.match(await (await blog.get("/admin/media?group=system")).text(), /face\.png[\s\S]*?title="Your picture"/);
  await blog.post("/admin/api/profile", JSON.stringify({ authorImage: "" }));
  const move = (url, to) => blog.form("/admin/media/move", { url, to, group: "posts" });
  assert.equal((await move(photo.url, "system")).headers.get("location"), "/admin/media?group=posts&done=moved-file");
  assert.equal((await move(logo.url, "posts")).status, 303);
  assert.deepEqual([await group(photo.url), await group(logo.url)], ["system", "posts"]);
  assert.equal((await blog.get(photo.url)).status, 200);
  assert.equal((await move(photo.url, "video")).status, 400);
  assert.equal((await move("/content/files/none.txt", "system")).status, 404);
});
test("a video plays in a post, also from the middle", async () => {
  const { url, video } = await (await blog.post("/admin/api/upload?name=film.mp4", "0123456789")).json();
  assert.equal(video, true);
  const part = async (range) => { const r = await blog.get(url, { range }); return [r.status, r.headers.get("content-range"), await r.text()]; };
  assert.equal((await blog.get(url)).headers.get("content-type"), "video/mp4");
  assert.equal((await blog.get(url)).headers.get("content-disposition"), null);
  assert.deepEqual(await part("bytes=0-"), [206, "bytes 0-9/10", "0123456789"]);
  assert.deepEqual(await part("bytes=2-4"), [206, "bytes 2-4/10", "234"]);
  assert.deepEqual(await part("bytes=-3"), [206, "bytes 7-9/10", "789"]);
  assert.deepEqual(await part("bytes=8-99"), [206, "bytes 8-9/10", "89"]);
  assert.deepEqual(await part("bytes=20-"), [416, "bytes */10", ""]);
  assert.equal((await part("bytes=0-1,4-5"))[0], 200);
  await blog.save("post", { title: "With film", body: `Look:\n\n<video controls preload="metadata" src="${url}"></video>\n`, tags: [] });
  assert.match(await (await blog.get("/with-film/")).text(), /<video controls preload="metadata" src="\/content\/files\//);
});
test("posts are in folders by year and month, which never show in an address", async () => {
  const at = (name) => relative(join(blog.dir, "data/content"), blog.where(name)).replaceAll("\\", "/"), now = new Date().toISOString().slice(0, 7).replace("-", "/");
  assert.equal(at("posts/old.md"), "posts/2024/05/old.md"); // was directly in posts when the blog started
  let r = await blog.save("post", { title: "Moves about", body: "x", tags: [], draft: true });
  assert.equal(at("posts/moves-about.md"), `posts/${now}/moves-about.md`);
  r = await blog.save("post", { ...r, title: "Moves about", body: "x", tags: [], draft: false, oldSlug: "moves-about", slug: "moves-about", hash: r.hash, date: "2021-01-31T23:59:59Z" });
  assert.equal(r.status, 200, r.error);
  assert.equal(at("posts/moves-about.md"), "posts/2021/01/moves-about.md");
  assert.equal((await blog.get("/moves-about/")).status, 200);
  await blog.save("post", { title: "Moves about", body: "x", tags: [], draft: false, oldSlug: "moves-about", slug: "moved", hash: r.hash, date: "2022-02-01T00:00:00Z" });
  assert.equal(at("posts/moved.md"), "posts/2022/02/moved.md");
  assert.ok(!existsSync(join(blog.dir, "data/content/posts/2021"))); // empty folders go
  assert.equal((await blog.get("/moves-about/")).headers.get("location"), "/moved/");
  await blog.form("/admin/posts/trash/moved", {});
  assert.ok(!existsSync(join(blog.dir, "data/content/posts/2022")));
  const id = (await (await blog.get("/admin/trash")).text()).match(/posts\/2022\/02\/moved\.md[\s\S]*?trash\/restore\/(\d+)/)[1];
  assert.equal((await blog.form(`/admin/trash/restore/${id}`, {})).status, 303);
  assert.equal(at("posts/moved.md"), "posts/2022/02/moved.md");
  await blog.save("page", { title: "Flat page", body: "x" });
  assert.equal(at("pages/flat-page.md"), "pages/flat-page.md");
});
test("files put anywhere by hand are found, and two with one name are reported, not mixed up", async () => {
  const put = (path, text) => { const p = join(blog.dir, "data/content", path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  const seen = async (url, words) => { for (let n = 0; n < 40; n++) { const r = await blog.get(url), t = await r.text(); if (r.status === 200 && words.test(t)) return true; await new Promise((ok) => setTimeout(ok, 100)); } return false; };
  put("posts/my notes/deep/by-hand.md", "---\ntitle: By hand\ndate: 2020-03-04T00:00:00Z\n---\n\nFirst copy\n");
  assert.ok(await seen("/by-hand/", /First copy/));
  put("posts/2019/01/by-hand.md", "---\ntitle: Twin\ndate: 2019-01-01T00:00:00Z\n---\n\nSecond copy\n");
  assert.ok(await seen("/admin", /Two files want the address \/by-hand\/[\s\S]*my notes\/deep\/by-hand\.md[\s\S]*2019\/01\/by-hand\.md/));
  assert.ok(await seen("/by-hand/", /First copy/)); // the one that was there first stays
  // Saving with the date of the twin must not write over it.
  const { hash } = JSON.parse((await (await blog.get("/admin/posts/edit/by-hand")).text()).match(/id="start">(.*?)<\/script>/)[1]);
  assert.equal((await blog.save("post", { title: "By hand", body: "x", tags: [], oldSlug: "by-hand", slug: "by-hand", hash, date: "2019-01-05T00:00:00Z" })).status, 409);
  assert.match(readFileSync(join(blog.dir, "data/content/posts/2019/01/by-hand.md"), "utf8"), /Second copy/);
  rmSync(join(blog.dir, "data/content/posts/2019"), { recursive: true });
  assert.equal((await blog.save("post", { title: "By hand", body: "x", tags: [], oldSlug: "by-hand", slug: "by-hand", hash, date: "2020-03-04T00:00:00Z" })).status, 200);
  assert.ok(existsSync(join(blog.dir, "data/content/posts/2020/03/by-hand.md")) && !existsSync(join(blog.dir, "data/content/posts/my notes")));
});
test("the profile is a window of its own, not a part of the settings", async () => {
  for (const old of ["/admin/profile", "/admin/settings/profile"]) assert.equal((await blog.get(old)).headers.get("location"), "/admin?profile", old);
  const settings = await (await blog.get("/admin/settings/general")).text();
  assert.doesNotMatch(settings.match(/id="settings-nav">[\s\S]*?<\/nav>/)[0], /profile/i);
  assert.match(settings, /<dialog id="profile"/); // opens over every page
  const save = async (values) => { const r = await blog.post("/admin/api/profile", JSON.stringify(values)); return { status: r.status, ...(await r.json()) }; };
  let r = await save({ authorName: "Mary <Ann>", authorSlug: "", authorBio: "Writes.", title: "Not from here" });
  assert.deepEqual([r.status, r.authorName, r.authorSlug, r.title], [200, "Mary <Ann>", "mary-ann", undefined]);
  assert.doesNotMatch(await (await blog.get("/")).text(), /Not from here/);
  assert.equal((await blog.get("/author/mary-ann/")).status, 200);
  assert.equal((await save({ authorSlug: "a/b" })).status, 400);
  assert.equal((await blog.post("/admin/api/profile", "{}", { cookie: "" })).status, 401);
  await save({ authorName: "", authorSlug: "", authorBio: "" });
});
test("every item of the settings menu is a card on the page of its group, in the same order", async () => {
  const text = async (url) => (await blog.get(url)).text(), plain = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+(On|Off)$/, "").trim();
  const nav = (await text("/admin/settings/general")).match(/id="settings-nav">([\s\S]*?)<\/nav>/)[1];
  const groups = [...nav.matchAll(/class="nav-label"[^>]*>([^<]+)<\/p>([\s\S]*?)<\/div>/g)].map(([, name, items]) => ({ name, items: [...items.matchAll(/<a href="([^"#]+)#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, url, id, label]) => ({ url, id, label: plain(label) })) }));
  assert.deepEqual(groups.map((g) => g.name), ["General settings", "Site design", "Account", "Advanced"]);
  for (const { name, items } of groups) {
    assert.equal(new Set(items.map((i) => i.url)).size, 1, name);
    const page = (await text(items[0].url)).match(/<main[\s\S]*<\/main>/)[0];
    assert.equal(plain(page.match(/<h1>([\s\S]*?)<\/h1>/)[1]), name);
    const cards = [...page.matchAll(/<section class="sheet[^"]*" id="([^"]+)">[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(([, id, title]) => [id, plain(title)]);
    assert.deepEqual(cards, items.map((i) => [i.id, i.label]), name);
  }
  for (const [old, now] of [["navigation", "site"], ["sharing", "general#sharing"], ["code", "advanced#code"]]) assert.equal((await blog.get(`/admin/settings/${old}`)).headers.get("location"), `/admin/settings/${now}`);
});
test("the scripts of the panel can share a page", () => { // two of them declaring the same name would stop the second
  const read = (name) => readFileSync(join(import.meta.dirname, "../admin/assets", name), "utf8");
  new Script(["admin.js", "picker.js", "editor.js", "choices.js"].map(read).join("\n"));
});
test("the top of a pasted Markdown file is read, and the rest stays exactly as it was", async () => {
  const top = async (text) => (await blog.post("/admin/api/read-markdown", JSON.stringify({ text }))).json(), rest = "Text \\* `a`  \n\n```yaml\n---\n# no title\n\tkey:   x\n```\n\n\n- [x] done\n";
  const a = await top(`---\r\ntitle: One\r\ndate: 2024-05-06\r\ntags: [Linux, NAS]\r\ncategories:\r\n  - nas\r\n  - Home\r\nsummary: Short.\r\npermalink: /2024/one-more/\r\nlayout: post\r\n---\r\n\r\n# One\r\n\r\n${rest.replace(/\n/g, "\r\n")}`);
  assert.deepEqual([a.found.title, a.found.date, a.found.description, a.found.slug, a.found.tags.length, a.ignored], ["One", "2024-05-06", "Short.", "one-more", 3, ["layout"]]);
  assert.equal(a.body, rest);
  const b = await top(`# Just *this*\n\n${rest}`);
  assert.deepEqual([b.found, b.body], [{ title: "Just this" }, rest]);
  assert.equal((await top("---\ntitle: One\n---\n\n# Two\n\nx")).body, "# Two\n\nx");
  assert.equal((await top(rest)).body, rest);
  assert.ok((await top("---\ntitle: [oops\n---\n\nx")).error);
  assert.equal((await blog.post("/admin/api/read-markdown", "{}", { cookie: "" })).status, 401);
});
test("a very long line at the top of a pasted text doesn't hold up the blog", async () => {
  const read = async (text) => (await blog.post("/admin/api/read-markdown", JSON.stringify({ text }))).json(), began = Date.now();
  assert.equal((await read(`# a${" ".repeat(500_000)}b\ntext`)).body, "text");
  await read(`# a${"#".repeat(500_000)}b\ntext`);
  assert.ok(Date.now() - began < 5000);
  for (const [text, title, body] of [["# One ##\n\nx", "One", "x"], ["# C#\nx", "C#", "x"], ["\n# One", "One", ""], ["One\n===\nx", "One", "x"], ["One\n==x", undefined, "One\n==x"], ["# One\n\n\nx\n", "One", "x\n"], ["## Two\nx", undefined, "## Two\nx"]]) {
    const r = await read(text);
    assert.deepEqual([r.found.title, r.body], [title, body], text);
  }
});
test("the app icons come in every size, follow the colour, and can be made from another picture", async () => {
  const get = async (path) => { const r = await blog.get(path); return { status: r.status, type: r.headers.get("content-type"), to: r.headers.get("location"), body: Buffer.from(await r.arrayBuffer()) }; };
  const side = (png) => png.readUInt32BE(16), sizes = [32, 48, 180, 192, 512], json = async (path) => JSON.parse((await get(path)).body);
  for (const n of sizes) { const r = await get(`/icon-${n}.png`); assert.deepEqual([r.status, r.type, side(r.body)], [200, "image/png", n]); }
  assert.equal((await get("/icon-64.png")).status, 404);
  const ico = await get("/favicon.ico");
  assert.deepEqual([ico.type, ico.body.readUInt16LE(2), ico.body.readUInt16LE(4)], ["image/x-icon", 1, 3]);
  assert.deepEqual((await json("/site.webmanifest")).icons.map((i) => i.purpose), ["any", "any", "maskable"]);
  assert.match(String((await get("/")).body), /rel="manifest"/);
  const listed = async () => (await json("/admin/api/media")).filter((f) => /^\/(icon|favicon)/.test(f.url)).map((f) => f.name);
  assert.deepEqual(await listed(), ["icon.svg", "favicon.ico", ...sizes.map((n) => `icon-${n}.png`)]);
  assert.equal((await blog.form("/admin/media/move", { url: "/icon.svg", to: "" })).status, 400);
  await blog.form("/admin/settings/design", { iconColor: "#0a7a4b" });
  const small = (await get("/icon-32.png")).body, at = small.indexOf("PLTE") + 4;
  assert.equal(small.subarray(at, at + 3).toString("hex"), "0a7a4b");
  await blog.form("/admin/settings/design", { iconColor: "" });
  // Another picture: the sizes made from it are used, and without them the picture itself.
  const icon = "/content/images/2026/12/mine.png", own = Object.fromEntries(await Promise.all(sizes.map(async (n) => [n, Buffer.concat([(await get(`/icon-${n}.png`)).body, Buffer.from("own")]).toString("base64")])));
  await blog.form("/admin/settings/design", { icon });
  assert.deepEqual([(await get("/icon-180.png")).to, (await get("/favicon.ico")).to, (await json("/site.webmanifest")).icons], [icon, icon, [{ src: icon, sizes: "any" }]]);
  const send = (sizes) => blog.post("/admin/api/app-icons", JSON.stringify({ icon, sizes }));
  assert.equal((await send({ ...own, 48: own[32] })).status, 400);
  assert.equal((await send(own)).status, 200);
  assert.match(String((await get("/icon-180.png")).body), /own$/);
  assert.deepEqual(await listed(), ["favicon.ico", ...sizes.map((n) => `icon-${n}.png`)]);
  // One of the app icons as the icon never leads in a circle
  await blog.form("/admin/settings/design", { icon: "/icon-512.png" });
  assert.equal((await get("/icon-512.png")).status, 200);
  await blog.form("/admin/settings/design", { icon: "" });
  assert.equal((await blog.post("/admin/api/app-icons", "{}", { cookie: "" })).status, 401);
});
