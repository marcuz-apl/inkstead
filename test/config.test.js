import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = process.env.CONTENT_DIR = join(import.meta.dirname, "../node_modules/.cache/config-test");
const { contentHome } = await import("../src/config.js");

test("the content folder of an older version is moved into data once, dates included", () => {
  const dir = mkdtempSync(join(tmpdir(), "inkstead-")), data = join(dir, "data"), old = join(dir, "content"), home = join(data, "content"), when = new Date("2025-03-04T05:06:07Z");
  assert.equal(contentHome(data, old, true), home); // a new blog
  assert.ok(!existsSync(home));
  mkdirSync(join(old, "posts"), { recursive: true });
  writeFileSync(join(old, "posts/a.md"), "A");
  utimesSync(join(old, "posts/a.md"), when, when);
  assert.equal(contentHome(data, old, false), old); // the data folder was chosen by hand: nothing is moved, nothing gets lost
  assert.equal(contentHome(data, old, true), home);
  assert.ok(!existsSync(old));
  assert.equal(readFileSync(join(home, "posts/a.md"), "utf8"), "A");
  assert.equal(statSync(join(home, "posts/a.md")).mtimeMs, when.getTime());
  mkdirSync(join(old, "posts"), { recursive: true }); // a leftover never replaces the blog
  assert.equal(contentHome(data, old, true), home);
  assert.ok(existsSync(join(home, "posts/a.md")));
  rmSync(dir, { recursive: true, force: true });
});
