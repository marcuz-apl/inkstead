import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { start } from "./helper.js";

const dir = mkdtempSync(join(tmpdir(), "inkstead-backup-")), home = join(dir, "data"), folder = join(home, "backups");
Object.assign(process.env, { DATA_DIR: home, CONTENT_DIR: "", ENV_FILE: join(dir, ".env") });
const { backUp, backupState, isDue, saveBackupChoices, slotAt, startBackups, turn } = await import("../src/backup.js");
const { saveSettings } = await import("../src/settings.js");
const { db } = await import("../src/db.js");
after(() => { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const made = () => readdirSync(folder).sort();
const write = (text) => writeFileSync(join(home, "content/posts/a.md"), `---\ntitle: A\n---\n\n${text}\n`);

test("the day of a backup follows the clock of the blog", () => {
  const at = (t, zone) => slotAt(Date.parse(t), 3, zone) - Date.UTC(2026, 0, 1) / 86_400_000;
  assert.equal(at("2026-01-02T02:59:00Z", "UTC"), 0);
  assert.equal(at("2026-01-02T03:00:00Z", "UTC"), 1);
  assert.equal(at("2026-01-02T03:00:00Z", "America/Halifax"), 0); // 23:00 the day before
  assert.equal(at("2026-01-02T07:00:00Z", "America/Halifax"), 1);
  // The night in which the clock jumps from 2 to 3 has its backup too
  assert.equal(slotAt(Date.parse("2026-03-08T06:00:00Z"), 2, "America/Halifax") - slotAt(Date.parse("2026-03-08T05:59:00Z"), 2, "America/Halifax"), 1);
});
test("when a backup is due", () => {
  const s = { every: "day", slot: "100" };
  assert.deepEqual([99, 100, 101, 105].map((d) => isDue(s, d)), [false, false, true, true]);
  assert.deepEqual([100, 106, 107].map((d) => isDue({ ...s, every: "week" }, d)), [false, false, true]);
  assert.equal(isDue(s, 90), true); // the clock was set back
  assert.equal(isDue({ ...s, slot: "" }, 100), true);
  assert.equal(isDue({ every: "off", slot: "" }, 100), false);
});
test("the schedule makes backups, skips a blog that hasn't changed, and deletes the oldest", async () => {
  saveSettings({ timeZone: "UTC" });
  const t = Date.parse("2026-05-01T04:00:00Z"), day = 86_400_000;
  write("one");
  await turn(t);
  assert.equal(made().length, 1);
  assert.match(made()[0], /^inkstead-auto-[\d-]+\.zip$/);
  assert.equal(backupState(t).next, "2 May 2026, 03:00");
  write("two");
  await turn(t + 60_000);
  assert.equal(made().length, 1); // not due yet
  await turn(t + day);
  assert.equal(made().length, 2);
  await turn(t + 2 * day); // nothing changed
  assert.equal(made().length, 2);
  assert.equal(backupState(t + 2 * day).next, "4 May 2026, 03:00");
  saveBackupChoices({ every: "day", at: "3", keep: "3" });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "inkstead-before-restore-1.zip"), "x");
  writeFileSync(join(folder, "mine.zip"), "x");
  const first = made()[0];
  for (let n = 3; n < 6; n++) { write(`text ${n}`); await turn(t + n * day); }
  assert.equal(made().filter((f) => f.includes("-auto-")).length, 3);
  assert.ok(!made().includes(first) && made().includes("mine.zip") && made().includes("inkstead-before-restore-1.zip")); // others are never deleted
  saveBackupChoices({ every: "off", at: "3", keep: "3" });
  write("last");
  await turn(t + 9 * day);
  assert.equal(made().filter((f) => f.includes("-auto-")).length, 3);
  saveBackupChoices({ every: "sometimes", at: "24", keep: "0" }); // not among the choices
  assert.deepEqual([backupState().every, backupState().at, backupState().keep], ["off", 3, 3]);
});
test("a problem is shown, and tried again an hour later", async () => {
  saveBackupChoices({ every: "day" });
  const t = Date.parse("2026-06-01T04:00:00Z"), quiet = console.error;
  rmSync(folder, { recursive: true });
  writeFileSync(folder, "in the way");
  console.error = () => {};
  try { await turn(t); } finally { console.error = quiet; }
  assert.match(backupState(t).problem, /could not be written/);
  rmSync(folder);
  await turn(t + 60_000);
  assert.ok(backupState(t).problem);
  await turn(t + 3_600_000);
  assert.equal(backupState(t).problem, "");
  assert.equal(made().length, 1);
});
test("what a stopped blog left half-way is cleared at the start", () => {
  writeFileSync(join(folder, "inkstead-auto-2026-01-01.zip.part"), "x");
  startBackups();
  assert.ok(!made().some((n) => n.endsWith(".part")));
});
test("in the panel: back up now, download, restore, and only after signing in", async () => {
  const blog = await start({ "posts/one.md": "---\ntitle: One\ndate: 2024-05-06T07:08:09Z\n---\n\nFirst text\n" });
  try {
    assert.equal((await blog.form("/admin/settings/backup/now", {})).status, 303);
    await blog.setup();
    const page = async () => (await blog.get("/admin/settings/advanced")).text();
    assert.match(await page(), /The first backup is made/);
    assert.equal((await blog.post("/admin/settings/backup/now", "", { origin: "https://evil.example" })).status, 403);
    assert.equal((await blog.form("/admin/settings/backup/now", {})).status, 303);
    const names = [...(await page()).matchAll(/href="\/admin\/backups\/(inkstead-auto-[^"]+)"/g)].map((m) => m[1]);
    assert.equal(names.length, 1);
    assert.equal(Buffer.from(await (await blog.get(`/admin/backups/${names[0]}`)).arrayBuffer()).subarray(0, 2).toString(), "PK");
    blog.put("posts/one.md", "---\ntitle: Changed\n---\n\nOther\n");
    assert.equal((await blog.form(`/admin/backups/${names[0]}/restore`, {})).headers.get("location"), "/admin/settings/advanced?done=restored-blog#backup");
    assert.match(blog.read("posts/one.md"), /First text/);
    assert.equal((await blog.form("/admin/settings/backup", { every: "week", at: "22", keep: "14" })).status, 303);
    const html = await page();
    for (const chosen of [/value="week" selected/, /value="22" selected/, /<option selected>14</, /Saved before a restore/]) assert.match(html, chosen);
    assert.doesNotMatch(blog.log(), /Error|\bat \//);
  } finally { await blog.stop(); }
});
