import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { password, start } from "./helper.js";

let blog;
beforeEach(async () => { blog = await start(); });
afterEach(() => blog.stop());
const login = (pw, headers) => blog.form("/admin/login", { username: "tester", password: pw }, headers);

test("setup needs the code, works once, and leaves no code behind", async () => {
  assert.equal((await blog.get("/admin")).headers.get("location"), "/admin/setup");
  const wrong = await blog.form("/admin/setup", { code: "AAAA-AAAA-AAAA-AAAA", username: "x1", password, again: password });
  assert.equal(wrong.status, 403);
  assert.doesNotMatch(await wrong.text(), new RegExp(blog.code()));
  assert.equal((await blog.form("/admin/setup", { code: blog.code(), username: "x1", password: "short", again: "short" })).status, 400);
  const code = blog.code();
  assert.equal((await blog.setup()).headers.get("location"), "/admin");
  assert.equal((await blog.get("/admin")).status, 200);
  assert.throws(() => blog.code());
  assert.equal((await blog.form("/admin/setup", { code, username: "second", password, again: password })).status, 403);
});
test("every admin address needs a session", async () => {
  await blog.setup();
  blog.cookie = "";
  for (const path of ["/admin", "/admin/posts", "/admin/posts/new", "/admin/media", "/admin/settings/general", "/admin/account", "/admin/backup", "/admin/trash", "/admin/tags", "/admin/zzz"]) {
    assert.match((await blog.get(path)).headers.get("location") || "", /^\/admin\/login/, path);
  }
  for (const path of ["/admin/api/media", "/admin/api/versions/post/x", "/admin/api/version/1"]) assert.equal((await blog.get(path)).status, 401, path);
  for (const path of ["/admin/api/save/post", "/admin/api/render", "/admin/api/upload?name=x.png"]) assert.equal((await blog.post(path, "{}")).status, 401, path);
  for (const path of ["/admin/settings/general", "/admin/tags/x", "/admin/posts/bulk", "/admin/media/trash", "/admin/trash/delete/1", "/admin/account/password", "/admin/posts/trash/x"]) {
    assert.match((await blog.form(path, {})).headers.get("location") || "", /^\/admin\/login/, path);
  }
});
test("cookie flags: Secure on https even when the proxy says http, and sign-in works on plain http too", async () => {
  const res = await blog.setup();
  assert.match(res.headers.get("set-cookie"), /^__Secure-inkstead=.*Path=\/admin; HttpOnly; SameSite=Lax; Secure/);
  const viaProxy = await login(password, { "x-forwarded-proto": "http", "sec-fetch-site": "same-origin" });
  assert.equal(viaProxy.headers.get("location"), "/admin");
  assert.match(viaProxy.headers.get("set-cookie"), /; Secure/);
  const plain = await login(password, { origin: blog.base });
  assert.match(plain.headers.get("set-cookie"), /^inkstead=/);
  assert.doesNotMatch(plain.headers.get("set-cookie"), /Secure/);
});
test("requests from other sites are refused", async () => {
  await blog.setup();
  assert.equal((await login(password, { origin: "https://evil.example" })).status, 403);
  assert.equal((await login(password, { origin: "null" })).status, 403);
  assert.equal((await login(password, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await login(password, { "sec-fetch-site": "same-site" })).status, 403);
  assert.equal((await blog.form("/admin/settings/general", { title: "Hacked" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await blog.post("/admin/api/save/post", '{"title":"x"}', { origin: "https://evil.example" })).status, 403);
});
test("guessing is slowed down per visitor, also when tries arrive together", async () => {
  await blog.setup();
  const guess = (ip) => login("wrong password 00", { "cf-connecting-ip": ip });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push(...(await Promise.all([guess("203.0.113.5"), guess("203.0.113.5"), guess("203.0.113.5")])).map((r) => r.status));
  assert.equal(codes.filter((c) => c === 401).length, 8);
  assert.equal((await login(password, { "cf-connecting-ip": "203.0.113.5" })).status, 429);
  assert.equal((await login(password, { "cf-connecting-ip": "203.0.113.6" })).status, 303);
});
test("many addresses of one IPv6 network count as one visitor", async () => {
  await blog.setup();
  const from = (ip) => blog.form("/admin/login", { username: "tester", password: "wrong wrong wrong" }, { "x-forwarded-for": ip }), statuses = [];
  for (let i = 1; i <= 9; i++) statuses.push((await from(i % 2 ? `2001:db8:1:2::${i}` : `2001:0DB8:1:2:aaaa:bbbb:cccc:${i}`)).status);
  assert.deepEqual(statuses, [...Array(8).fill(401), 429]);
  assert.equal((await from("2001:db8:1:3::1")).status, 401);
  assert.equal((await from("203.0.113.9")).status, 401);
});
test("strangers can't lock out a device that has signed in before", async () => {
  const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]), device = cookiesOf(await blog.setup()).find((c) => c.includes("-device="));
  const from = (ip, pw, cookie = "", username = "tester") => blog.form("/admin/login", { username, password: pw }, { "cf-connecting-ip": ip, cookie });
  assert.match((await login(password)).headers.getSetCookie()[1], /^__Secure-inkstead-device=.*Path=\/admin; HttpOnly; SameSite=Lax; Secure; Max-Age=31536000/);
  for (let i = 0; i < 99; i += 3) await Promise.all([0, 1, 2].map((k) => from(`198.51.100.${i + k}`, "wrong password 00")));
  await from("198.51.100.200", "wrong password 00");
  assert.equal((await from("203.0.113.7", password)).status, 429); // a new device has to wait
  assert.equal((await from("203.0.113.7", password, "__Secure-inkstead-device=made-up")).status, 429);
  assert.equal((await from("203.0.113.7", password, device, "someone")).status, 429); // only for its own user
  // The setup's token was replaced by the sign-in above, which came without it, so both still count
  const res = await from("198.51.100.1", password, device), fresh = cookiesOf(res).find((c) => c.includes("-device="));
  assert.equal(res.status, 303);
  assert.equal((await from("203.0.113.7", password, device)).status, 429); // each token is replaced when it is used
  // Changing the password works too, and other devices count as strangers after it
  blog.take(res);
  const next = "another test password";
  assert.equal((await blog.form("/admin/account/password", { current: password, password: next, again: next })).status, 303);
  // It opens nothing by itself, and has 8 tries of its own
  assert.match((await blog.get("/admin", { cookie: fresh })).headers.get("location"), /login/);
  const tries = [];
  for (let i = 0; i < 9; i++) tries.push((await from(`203.0.113.${i}`, "wrong password 00", fresh)).status);
  assert.deepEqual(tries, [...Array(8).fill(401), 429]);
});
test("other users of the computer can't read the database", { skip: process.platform === "win32" && "Windows has other rules" }, () => {
  assert.equal(statSync(join(blog.dir, "data/inkstead.db")).mode & 0o077, 0);
});
test("sign-out ends the session; next can't point to another site", async () => {
  await blog.setup();
  const old = blog.cookie;
  const res = await blog.form("/admin/login", { username: "tester", password, next: "//evil.example" });
  assert.equal(res.headers.get("location"), "/admin");
  await blog.form("/admin/logout", {});
  blog.cookie = old;
  assert.match((await blog.get("/admin")).headers.get("location"), /login/);
});
test("changing the password needs the old one and signs out other devices", async () => {
  await blog.setup();
  const other = blog.cookie;
  blog.take(await login(password));
  const next = "another test password";
  assert.equal((await blog.form("/admin/account/password", { current: "nope", password: next, again: next })).status, 403);
  assert.equal((await blog.form("/admin/account/password", { current: password, password: next, again: next })).status, 303);
  assert.equal((await blog.get("/admin")).status, 200);
  blog.cookie = other;
  assert.equal((await blog.get("/admin")).status, 303);
  assert.equal((await login(password)).status, 401);
  assert.equal((await login(next)).status, 303);
});
test("the pages that take a new password show its rules, and the sign-in page tells what to do without one", async () => {
  const rules = /name="password"[^>]*aria-describedby="password-rules"[\s\S]*At least 12 characters[\s\S]*At least 5 different characters[\s\S]*Not the same as the user name/;
  assert.match(await (await blog.get("/admin/setup")).text(), rules);
  // What the rules on the page say is what the blog accepts.
  const make = async (pw) => (await blog.form("/admin/setup", { code: blog.code(), username: "tester-of-blog", password: pw, again: pw })).status;
  for (const bad of ["elevenchars", "aaaabbbbcccc", "Tester-of-blog"]) assert.equal(await make(bad), 400, bad);
  assert.equal(await make("abcdeabcdeab"), 303);
  blog.cookie = "";
  assert.match(await (await blog.get("/admin/login")).text(), /Forgot your password\?[\s\S]*npm run reset-password/);
  blog.take(await blog.form("/admin/login", { username: "tester-of-blog", password: "abcdeabcdeab" }));
  assert.match(await (await blog.get("/admin/account")).text(), rules);
});
