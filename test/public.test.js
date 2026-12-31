import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, before, test } from "node:test";
import { start } from "./helper.js";

let blog;
const post = (title, more = "", body = "Some text.") => `---\ntitle: "${title}"\ndate: 2025-01-02T03:04:05Z\ntags: [Linux]\n${more}---\n\n${body}\n`;
before(async () => {
  blog = await start({
    "posts/first.md": post("First <post>", "", "Hello zebra.\n\n## Part one\n\n```shell\necho <hi>\n```\n\n> [!NOTE]\n> Mind this."),
    "posts/hidden.md": post("Hidden", "draft: true\n", "secretword"),
    "posts/later.md": post("Later").replace("2025", "2999"),
    "posts/broken.md": "---\ntitle: [oops\n---\nBroken body",
    "pages/about.md": "---\ntitle: About\n---\nAbout me",
    "images/a.svg": "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
    "files/run.cmd": "echo hi",
  });
});
after(() => blog.stop());

test("shows posts and pages, escapes titles", async () => {
  const home = await (await blog.get("/")).text();
  assert.match(home, /First &lt;post&gt;/);
  assert.match(home, /Inkstead <small class="version">\d\.\d\.\d<\/small>\s*<\/a>/); // the version, after the name in the header
  const page = await (await blog.get("/first/")).text();
  assert.match(page, /<h2 id="part-one">/);
  assert.match(page, /callout note/);
  assert.match(page, /&lt;/);
  assert.equal((await blog.get("/about/")).status, 200);
});
test("drafts, scheduled and broken posts stay private everywhere", async () => {
  for (const path of ["/hidden/", "/later/", "/broken/"]) assert.equal((await blog.get(path)).status, 404, path);
  for (const path of ["/", "/feed.xml", "/sitemap.xml", "/tag/linux/", "/search/?q=secretword", "/search/?q=later"]) {
    const text = await (await blog.get(path)).text();
    assert.doesNotMatch(text, /Hidden|\/later\/|\/broken\/|\/hidden\//, path);
  }
});
test("the header has the menu, the name, search and sign-in", async () => {
  const html = await (await blog.get("/")).text();
  const header = html.match(/<header class="site-header">[\s\S]*?<\/header>/)[0];
  assert.match(header, /Home[\s\S]*About[\s\S]*Inkstead[\s\S]*data-search[\s\S]*href="\/admin"[^>]*aria-label="Sign in"/);
  const burger = header.match(/<details class="burger">[\s\S]*<\/details>/)[0]; // the same links for phones
  assert.match(burger, /href="\/"[^>]*>Home[\s\S]*href="\/about\/"[^>]*>About[\s\S]*href="\/admin"[^>]*>Sign in/);
  assert.equal((await blog.get("/theme/icon.svg")).headers.get("content-type"), "image/svg+xml");
  assert.equal((await blog.get("/theme/site.js")).status, 200);
  // The light/dark button; its script runs before the page is drawn, here and in the admin panel.
  assert.match(header, /class="sign-in"[^>]*>[\s\S]*?<\/a>\s*<button[^>]*data-look-button/); // the last item
  for (const page of [html, await (await blog.get("/admin/setup")).text()]) assert.match(page.split("</head>")[0], /<script src="\/theme\/look\.js[^>]*><\/script>/);
  assert.equal((await blog.get("/theme/look.js")).status, 200);
});
test("the search window finds live posts only", async () => {
  assert.deepEqual(await (await blog.get("/search.json")).json(), []);
  const all = await (await blog.get("/search.json?q=e")).json();
  for (const r of all) assert.equal((await blog.get(r.url)).status, 200, r.url);
});
test("the RSS link opens a page people can read, and the feed holds full addresses", async () => {
  assert.match(await (await blog.get("/")).text(), /href="\/follow\/">RSS/);
  assert.match(await (await blog.get("/follow/")).text(), /value="https:\/\/inkstead\.alfazen\.org\/feed\.xml"/);
  const feed = await (await blog.get("/feed.xml")).text();
  assert.match(feed, /<link>https:\/\/inkstead\.alfazen\.org\/first\/<\/link>/);
  assert.doesNotMatch(feed, /secretword/);
});
test("one odd character in a post doesn't break the feed", async () => {
  blog.put("posts/odd.md", "---\ntitle: Odd\u0001 one\ndate: 2026-01-01\n---\n\nfrom Word\u000bnext line\n");
  await new Promise((ok) => setTimeout(ok, 1600));
  const xml = await (await blog.get("/feed.xml")).text();
  assert.match(xml, /from Wordnext line/);
  assert.doesNotMatch(xml, /[\x00-\x08\x0b\x0c\x0e-\x1f]/);
  rmSync(blog.where("posts/odd.md"));
  await new Promise((ok) => setTimeout(ok, 1600));
});
test("search finds text and survives odd input", async () => {
  assert.match(await (await blog.get("/search/?q=zeb")).text(), /<mark>zebra<\/mark>/);
  for (const q of ['"', "* OR", "NEAR(", "<script>alert(1)</script>"]) {
    const res = await blog.get(`/search/?q=${encodeURIComponent(q)}`);
    assert.equal(res.status, 200);
    assert.doesNotMatch(await res.text(), /<script>/);
  }
});
test("a file changed or removed by hand shows up; a typo keeps the last good copy", async () => {
  blog.put("posts/byhand.md", post("By hand"));
  await new Promise((r) => setTimeout(r, 1600));
  assert.equal((await blog.get("/byhand/")).status, 200);
  blog.put("posts/byhand.md", "---\ntitle: [oops\n---\nBad");
  await new Promise((r) => setTimeout(r, 1600));
  assert.match(await (await blog.get("/byhand/")).text(), /By hand/);
});
test("only images and files are served from the content folder", async () => {
  for (const path of ["/content/posts/hidden.md", "/content/images/../posts/hidden.md", "/content/images/%2e%2e/posts/hidden.md", "/content/images/..%2fposts%2fhidden.md", "/content/images/..%5cposts%5chidden.md",
    "/content/files/run.cmd::$DATA", "/content/.trash/x", "/theme/..%2fpackage.json", "/theme/base.njk", "/data/inkstead.db", "/admin/assets/..%2fedit.njk"]) {
    const res = await blog.get(path);
    assert.ok(res.status >= 400 || /^\/admin\/(setup|login)/.test(res.headers.get("location")), path);
  }
  const svg = await blog.get("/content/images/a.svg");
  assert.match(svg.headers.get("content-security-policy"), /sandbox/);
  const cmd = await blog.get("/content/files/run.cmd");
  assert.equal(cmd.headers.get("content-disposition"), "attachment");
  assert.equal(cmd.headers.get("x-content-type-options"), "nosniff");
});
test("redirects are relative and never leave the blog, whatever the proxy says", async () => {
  for (const proto of ["http", "https"]) {
    const headers = { "x-forwarded-proto": proto, "x-forwarded-host": "inkstead.alfazen.org" };
    assert.equal((await blog.get("/", headers)).status, 200);
    assert.equal((await blog.get("/first/", headers)).status, 200);
    assert.equal((await blog.get("/first", headers)).headers.get("location"), "/first/");
  }
  for (const path of ["//evil.example", "/\\evil.example", "//evil.example/x"]) {
    const to = (await blog.get(path)).headers.get("location");
    assert.ok(!to || /^\/[^/\\]/.test(to), `${path} -> ${to}`);
  }
});
