import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { password, start } from "./helper.js";

// Only the pure parts are used here; the real blog runs with its own folders.
process.env.DATA_DIR = process.env.CONTENT_DIR = join(import.meta.dirname, "../node_modules/.cache/mfa-test");
const { codeAt, stepAt } = await import("../src/mfa.js");

let blog;
beforeEach(async () => { blog = await start(); await blog.setup(); });
afterEach(() => blog.stop());

const text = async (res) => (await res).text();
const login = (headers) => blog.form("/admin/login", { username: "tester", password }, headers);
const ticketIn = (html) => html.match(/name="ticket" value="([^"]+)"/)?.[1];
const enter = (ticket, values, headers) => blog.form("/admin/login/code", { ticket, ...values }, headers);
const keyOnPage = async () => (await text(blog.get("/admin/account/mfa"))).match(/class="key">([^<]+)/)[1].replaceAll(" ", "");
const codesIn = (html) => [...html.matchAll(/<li>([A-Z0-9]{5}-[A-Z0-9]{5})<\/li>/g)].map((m) => m[1]);
const turnOn = async () => {
  const secret = await keyOnPage();
  const left = 30_000 - Date.now() % 30_000; // the code would run out while the password is checked
  if (left < 2_000) await new Promise((ok) => setTimeout(ok, left));
  const html = await text(blog.form("/admin/account/mfa", { code: codeAt(secret, stepAt(Date.now()) - 1), current: password }));
  return { secret, codes: codesIn(html) };
};

test("codes match the published examples", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // RFC 6238, appendix B
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]]) assert.equal(codeAt(secret, stepAt(seconds * 1000)), code);
});
test("setting up needs a right code and the password, and signs out other devices", async () => {
  const other = blog.cookie;
  blog.take(await login());
  const secret = await keyOnPage();
  assert.equal(await keyOnPage(), secret);
  assert.match(await text(blog.get("/admin/account/mfa")), /<svg class="qr"/);
  const code = codeAt(secret, stepAt(Date.now()));
  assert.equal((await blog.form("/admin/account/mfa", { code, current: "wrong" })).status, 403);
  assert.equal((await blog.form("/admin/account/mfa", { code: codeAt(secret, 1), current: password })).status, 400);
  assert.equal((await login()).status, 303); // still off
  assert.equal(codesIn(await text(blog.form("/admin/account/mfa", { code, current: password }))).length, 10);
  const account = await text(blog.get("/admin/account"));
  assert.match(account, /You have 10 recovery codes left/);
  assert.ok(!account.includes(secret));
  blog.cookie = other;
  assert.equal((await blog.get("/admin")).status, 303);
});
test("signing in takes the code, which works once; the password alone opens nothing", async () => {
  const { secret } = await turnOn();
  blog.cookie = "";
  const first = await blog.form("/admin/login", { username: "tester", password, next: "/admin/posts" });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("set-cookie"), null);
  const ticket = ticketIn(await first.text());
  assert.equal((await enter(ticket, { code: "" })).status, 401);
  assert.equal((await enter(ticket, { code: codeAt(secret, 1) })).status, 401);
  assert.equal((await enter("made-up", { code: codeAt(secret, stepAt(Date.now())) })).status, 401);
  const code = codeAt(secret, stepAt(Date.now()));
  const done = await enter(ticket, { code });
  assert.equal(done.headers.get("location"), "/admin/posts");
  blog.take(done);
  assert.equal((await blog.get("/admin")).status, 200);
  assert.equal((await enter(ticket, { code })).status, 401); // the ticket is used up
  assert.equal((await enter(ticketIn(await text(login())), { code })).status, 401); // and so is the code
});
test("a recovery code signs in once", async () => {
  const { codes } = await turnOn();
  blog.cookie = "";
  const again = async () => enter(ticketIn(await text(login())), { recovery: codes[0].toLowerCase().replace("-", " ") });
  assert.match((await again()).headers.get("location"), /account\?done=recovered/);
  assert.equal((await again()).status, 401);
});
test("guessing codes is stopped per account, also from many addresses and with the right password", async () => {
  const { secret } = await turnOn();
  blog.cookie = "";
  const statuses = [];
  for (let i = 0; i < 10; i++) {
    const from = { "cf-connecting-ip": `203.0.113.${i}` };
    statuses.push((await enter(ticketIn(await text(login(from))), { code: codeAt(secret, i + 1) }, from)).status);
  }
  assert.deepEqual(statuses, [...Array(8).fill(401), 429, 429]);
});
test("turning off, new recovery codes and revoking need the password", async () => {
  const { secret, codes } = await turnOn();
  for (const action of ["codes", "off", "revoke", "require"]) assert.equal((await blog.form(`/admin/account/mfa/${action}`, { current: "wrong" })).status, 403, action);
  const fresh = codesIn(await text(blog.form("/admin/account/mfa/codes", { current: password })));
  assert.equal(fresh.length, 10);
  assert.ok(!fresh.includes(codes[0]));
  assert.match((await blog.form("/admin/account/mfa/revoke", { current: password })).headers.get("location"), /\/mfa\?done=revoked/);
  assert.notEqual(await keyOnPage(), secret);
  await turnOn();
  assert.equal((await blog.form("/admin/account/mfa/off", { current: password })).status, 303);
  assert.equal((await login()).status, 303);
});
test("when it is required, nothing opens until it is set up, and it can't be turned off", async () => {
  assert.equal((await blog.form("/admin/account/mfa/require", { required: "yes", current: password })).status, 303);
  for (const p of ["/admin", "/admin/posts/new", "/admin/account", "/admin/backup"]) assert.equal((await blog.get(p)).headers.get("location"), "/admin/account/mfa", p);
  assert.equal((await blog.form("/admin/account/mfa/require", { required: "", current: password })).headers.get("location"), "/admin/account/mfa");
  assert.equal((await blog.get("/admin/api/media")).status, 403);
  await turnOn();
  assert.equal((await blog.get("/admin")).status, 200);
  assert.equal((await blog.form("/admin/account/mfa/off", { current: password })).status, 400);
  await blog.form("/admin/account/mfa/require", { required: "", current: password });
  assert.equal((await blog.form("/admin/account/mfa/off", { current: password })).status, 303);
});
test("a sign-in that waits for its code ends when the sign-in is made anew or the phone is unlinked", async () => {
  await turnOn();
  const waiting = ticketIn(await text(login())), db = new DatabaseSync(join(blog.dir, "data/inkstead.db"));
  // as npm run reset-mfa does, in another process
  const secret = db.prepare("SELECT totp_secret FROM users").get().totp_secret;
  db.exec("UPDATE users SET totp_secret = ''");
  assert.equal((await enter(waiting, { code: "" })).status, 401);
  // as npm run reset-password does: the new owner gets the number of the old one
  db.prepare("UPDATE users SET totp_secret = ?").run(secret);
  db.exec("DELETE FROM users");
  db.close();
  await blog.get("/admin/setup");
  await blog.form("/admin/setup", { code: blog.code(), username: "owner", password: "another password 22", again: "another password 22" });
  const res = await enter(waiting, { code: "" });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("set-cookie"), null);
});
test("npm run reset-mfa lets a locked-out owner in with the password", async () => {
  await turnOn();
  const child = spawn(process.execPath, ["src/reset-mfa.js"], { env: { ...process.env, DATA_DIR: join(blog.dir, "data") } });
  child.stdin.end("yes\n");
  assert.equal((await once(child, "exit"))[0], 0);
  assert.equal((await blog.get("/admin")).status, 303);
  assert.equal((await login()).status, 303);
});
