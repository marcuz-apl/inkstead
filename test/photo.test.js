import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { withoutHiddenData } from "../src/photo.js";
import { start } from "./helper.js";

// Tiny pictures and a video, each with a made-up place, camera and remarks in it. The .jpg has a second file behind the picture,
// as phones make them, and lies on its side.
const files = Object.fromEntries(Object.entries(JSON.parse(readFileSync(new URL("photos.json", import.meta.url), "utf8"))).map(([k, v]) => [k, Buffer.from(v, "base64")]));
const hidden = ["Secret", "GPS", "53.5461", "2026:12:30"];
let blog;
before(async () => { blog = await start(); await blog.setup(); });
after(() => blog.stop());

test("the place and other hidden data are taken out of photos and videos, and the picture stays", async () => {
  for (const [ext, bytes] of Object.entries(files)) {
    assert.ok(hidden.some((s) => bytes.includes(s)), ext);
    const { url } = await (await blog.post(`/admin/api/upload?name=trip.${ext}`, bytes)).json();
    const saved = readFileSync(join(blog.dir, "data", url));
    for (const s of hidden) assert.ok(!saved.includes(s), `${s} in ${ext}`);
    assert.ok(withoutHiddenData(saved).equals(saved), ext); // nothing left to do
    assert.ok(saved.length > 100);
  }
  const jpg = withoutHiddenData(files.jpg), turned = Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]);
  assert.ok(jpg.includes(turned) && jpg.includes("ICC_PROFILE")); // the direction and the colours are kept
  assert.equal(jpg.lastIndexOf(Buffer.from([0xff, 0xd9])), jpg.length - 2);
  for (const kind of ["png", "webp"]) assert.ok(withoutHiddenData(files[kind]).includes(turned), kind);
  for (const kind of ["avif", "mp4"]) assert.equal(withoutHiddenData(files[kind]).length, files[kind].length, kind); // nothing in it moved
});
test("other files stay as they are, and a damaged photo that may hold a place is refused", async () => {
  for (const b of [Buffer.from("%PDF-1.7 GPS"), Buffer.from("x"), Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1")]) assert.ok(withoutHiddenData(b).equals(b));
  const bad = Buffer.concat([files.png.subarray(0, -60), Buffer.from("Exif\0\0")]), res = await blog.post("/admin/api/upload?name=bad.png", bad);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /damaged/);
  // Whatever is cut off or changed, it ends with an answer and never with a crash
  for (const bytes of Object.values(files)) for (let i = 0; i < 400; i++) {
    const b = Buffer.from(i % 2 ? bytes : bytes.subarray(0, Math.floor((bytes.length * i) / 400)));
    if (i % 2) for (let k = 0; k < 3; k++) b[(i * 7919 + k * 104729) % b.length] = (i * 31 + k * 17) % 256;
    try { withoutHiddenData(b); } catch (e) { assert.match(e.message, /damaged/); }
  }
});
