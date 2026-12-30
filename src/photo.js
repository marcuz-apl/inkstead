// Takes hidden data out of pictures and videos before they are saved: above all the place where they were taken, but also the
// camera, the time and earlier versions of the picture. What you see stays exactly the same, since nothing is compressed again.
// Only the direction of the picture is kept, because without it a photo from a phone would lie on its side.
import { crc32 } from "node:zlib";
import { UserError } from "./errors.js";

const text = (b, at, length = 4) => b.toString("latin1", at, at + length);

// The direction (2 to 8) from EXIF data, or 1 for upright.
function direction(tiff) {
  try {
    const little = text(tiff, 0, 2) === "II", two = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)), start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let i = 0, n = two(start); i < n; i++) { const at = start + 2 + 12 * i; if (two(at) === 0x0112) { const d = two(at + 8); return d >= 2 && d <= 8 ? d : 1; } }
  } catch { /* cut off or damaged: nothing to keep */ }
  return 1;
}
// EXIF data that says nothing but the direction
const onlyDirection = (d) => Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, d, 0, 0, 0, 0, 0, 0]);

function jpeg(b) {
  const out = [];
  let turned = 1, i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new RangeError("not a marker");
    while (b[i + 1] === 0xff) i++; // filling
    const kind = b[i + 1];
    if (kind === 0xd9 || kind === undefined) break; // the end. Phones can put a second picture or a short video behind it.
    if (kind === 0x01 || (kind >= 0xd0 && kind <= 0xd7)) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    const size = b.readUInt16BE(i + 2), part = b.subarray(i, i + 2 + size);
    if (size < 2) throw new RangeError("no length");
    i += 2 + size;
    if (kind === 0xe1 && text(part, 4, 6) === "Exif\0\0") turned = direction(part.subarray(10));
    // Kept: the basics (APP0), the colours (ICC in APP2, and APP14) and everything that isn't an extra.
    const extra = (kind >= 0xe1 && kind <= 0xef && kind !== 0xee && !(kind === 0xe2 && text(part, 4, 11) === "ICC_PROFILE")) || kind === 0xfe;
    if (!extra) out.push(part);
    if (kind !== 0xda) continue;
    const from = i; // the picture itself, up to the next marker
    for (;;) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i + 1 >= b.length) { i = b.length; break; }
      if (b[i + 1] === 0 || (b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) i += 2; else if (b[i + 1] === 0xff) i++; else break;
    }
    out.push(b.subarray(from, i));
  }
  const head = [b.subarray(0, 2)];
  if (out[0]?.[1] === 0xe0) head.push(out.shift());
  if (turned > 1) { const exif = onlyDirection(turned); head.push(Buffer.from([0xff, 0xe1, 0, exif.length + 8]), Buffer.from("Exif\0\0", "latin1"), exif); }
  return Buffer.concat([...head, ...out, Buffer.from([0xff, 0xd9])]);
}

function png(b) {
  const out = [b.subarray(0, 8)];
  for (let i = 8; i < b.length;) {
    const size = b.readUInt32BE(i), kind = text(b, i + 4), whole = b.subarray(i, i + 12 + size);
    if (whole.length < 12 + size) throw new RangeError("cut off");
    if (kind === "eXIf") {
      const d = direction(whole.subarray(8, 8 + size));
      if (d > 1) { const c = Buffer.concat([Buffer.alloc(4), Buffer.from("eXIf"), onlyDirection(d), Buffer.alloc(4)]); c.writeUInt32BE(c.length - 12); c.writeUInt32BE(crc32(c.subarray(4, -4)), c.length - 4); out.push(c); }
    } else if (!["tEXt", "zTXt", "iTXt", "tIME"].includes(kind)) out.push(whole);
    i += whole.length;
    if (kind === "IEND") break;
  }
  return Buffer.concat(out);
}

function webp(b) {
  const out = [];
  let turned = 1;
  for (let i = 12; i + 8 <= Math.min(b.length, 8 + b.readUInt32LE(4));) {
    const size = b.readUInt32LE(i + 4), kind = text(b, i), whole = b.subarray(i, i + 8 + size + (size % 2));
    if (whole.length < 8 + size) throw new RangeError("cut off");
    if (kind === "EXIF") turned = direction(whole.subarray(text(whole, 8, 6) === "Exif\0\0" ? 14 : 8));
    if (["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"].includes(kind)) out.push(size % 2 && whole.length < 9 + size ? Buffer.concat([whole, Buffer.alloc(1)]) : whole);
    i += 8 + size + (size % 2);
  }
  if (!out.length) throw new RangeError("no picture");
  if (text(out[0], 0) === "VP8X") {
    const first = out[0] = Buffer.from(out[0]); // which extras there are: no EXIF (8) and no XMP (4)
    first[8] &= ~0x0c;
    if (turned > 1) { first[8] |= 8; const exif = onlyDirection(turned), head = Buffer.from("EXIF\0\0\0\0", "latin1"); head.writeUInt32LE(exif.length, 4); out.push(head, exif); }
  }
  const body = Buffer.concat(out), head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([head, body]);
}

// The boxes of AVIF, HEIC, MP4 and MOV. Everything in them points to places in the file, so nothing may move:
// the hidden data is written over instead.
function* boxes(b, from, to) {
  for (let i = from; i + 8 <= to;) {
    let size = b.readUInt32BE(i), head = 8;
    if (size === 1) { size = Number(b.readBigUInt64BE(i + 8)); head = 16; } else if (size === 0) size = to - i;
    if (size < head || i + size > to) throw new RangeError("a box that doesn't fit");
    yield { kind: text(b, i + 4), at: i, start: i + head, end: i + size };
    i += size;
  }
}
const noExif = Buffer.from([0, 0, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0]);
function pictureBoxes(b) {
  const meta = [...boxes(b, 0, b.length)].find((x) => x.kind === "meta");
  if (!meta) return;
  const parts = [...boxes(b, meta.start + 4, meta.end)], info = parts.find((x) => x.kind === "iinf"), place = parts.find((x) => x.kind === "iloc"), data = parts.find((x) => x.kind === "idat"), hidden = new Map();
  if (!info || !place) return;
  for (const x of boxes(b, info.start + (b[info.start] ? 8 : 6), info.end)) {
    const version = b[x.start], id = version === 3 ? b.readUInt32BE(x.start + 4) : b.readUInt16BE(x.start + 4), kind = version >= 2 && text(b, x.start + (version === 3 ? 10 : 8));
    if (kind === "Exif" || kind === "mime") hidden.set(id, kind); // "mime" is XMP
  }
  let at = place.start;
  const version = b[at], sizes = b.readUInt16BE(at + 4), number = (size) => { let n = 0; for (let k = 0; k < size; k++) n = n * 256 + b.readUInt8(at++); return n; };
  at += 6;
  const [offset, length, base, index] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, version ? sizes & 15 : 0];
  for (let n = number(version < 2 ? 2 : 4); n > 0; n--) {
    const id = number(version < 2 ? 2 : 4), how = version ? number(2) & 15 : 0;
    number(2);
    const start = number(base) + (how === 1 && data ? data.start : 0);
    for (let k = number(2); k > 0; k--) { number(index); const from = start + number(offset), size = number(length); if (!hidden.has(id)) continue; if (how > 1 || !size || from + size > b.length) throw new RangeError("elsewhere");
      // Programs refuse the whole picture if this isn't valid any more, so what is left is an empty list, or spaces for XMP.
      b.fill(hidden.get(id) === "Exif" ? 0 : 0x20, from, from + size);
      if (hidden.get(id) === "Exif") { if (size < noExif.length || k > 1) throw new RangeError("in pieces"); noExif.copy(b, from); }
    }
  }
}
function videoBoxes(b, from = 0, to = b.length) {
  for (const x of boxes(b, from, to)) {
    if (["moov", "trak", "moof", "traf"].includes(x.kind)) videoBoxes(b, x.start, x.end);
    else if (x.kind === "uuid" || (from && ["udta", "meta"].includes(x.kind))) { b.write("free", x.at + 4, "latin1"); b.fill(0, x.start, x.end); }
  }
}

const signs = ["Exif\0\0", "eXIf", "EXIF", "ns.adobe.com/xap", "Photoshop 3.0", "\xa9xyz", "ISO6709"].map((s) => Buffer.from(s, "latin1"));
export function withoutHiddenData(bytes) {
  const kind = text(bytes, 0, 3) === "\xff\xd8\xff" ? jpeg : text(bytes, 0, 8) === "\x89PNG\r\n\x1a\n" ? png : text(bytes, 0) === "RIFF" && text(bytes, 8) === "WEBP" ? webp : ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(text(bytes, 4)) ? "boxes" : null;
  if (!kind) return bytes;
  try {
    if (kind !== "boxes") return kind(bytes);
    const copy = Buffer.from(bytes);
    pictureBoxes(copy);
    videoBoxes(copy);
    return copy;
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    // Damaged or unusual. It is taken as it is, unless something hidden is in it that can't be taken out.
    if (!signs.some((s) => bytes.includes(s))) return bytes;
    throw new UserError("The hidden data in this file, such as the place where it was taken, can't be removed because the file is damaged. Open it in a picture app, save it again and try once more.");
  }
}
