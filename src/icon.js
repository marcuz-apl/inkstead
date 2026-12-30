// The Inkstead icon in any colour. The shapes are files in the theme folder; only their colours are replaced.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { config } from "./config.js";
import { madeFolder } from "./content.js";
import { UserError } from "./errors.js";
import { getSettings, saveSettings } from "./settings.js";

const parts = (colour) => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
const mix = (colour, white) => parts(colour).map((n) => Math.round(n + (255 - n) * white));
// For dark screens
export const lighter = (colour) => `#${mix(colour, 0.45).map((n) => n.toString(16).padStart(2, "0")).join("")}`;

export function iconSvg(colour) {
  const svg = readFileSync(join(config.themeDir, "icon.svg"), "utf8");
  return colour ? svg.replace("#1d5bb0", colour).replace("#82b4f3", lighter(colour)) : svg;
}

// The sizes that browsers and phones ask for. 32 and 48 are the drawing alone; the larger ones fill the whole square.
// A palette runs from the background colour to white, or from clear to the colour, so a new palette is a new colour.
export function iconPng(size, colour) {
  const png = readFileSync(join(config.themeDir, `icon-${size}.png`)), at = png.indexOf("PLTE");
  if (!colour || at < 0) return png;
  const length = png.readUInt32BE(at - 4), clear = png.includes("tRNS");
  for (let i = 0; i < length / 3; i++) png.set(clear ? parts(colour) : mix(colour, i / (length / 3 - 1)), at + 4 + i * 3);
  png.writeUInt32BE(crc32(png.subarray(at, at + 4 + length)), at + 4 + length);
  return png;
}

// ---- The app icons of the blog --------------------------------------------
// Made from the Inkstead icon, or from a picture chosen as the blog's icon. The Design window makes the sizes
// of a chosen picture in the browser, since resizing pictures would need a large library here.
export const madeSizes = [32, 48, 180, 192, 512];
const folder = join(config.contentDir, "images", madeFolder);
export const isAppIcon = (url) => /^\/(?:icon(?:-\d+)?\.(?:svg|png)|favicon\.ico)(?:\?|$)/.test(url || "");
const ownIcon = () => { const { icon } = getSettings(); return icon && !isAppIcon(icon) ? icon : ""; };
const sizeOf = (png) => (png.length > 33 && png.subarray(0, 8).toString("latin1") === "\x89PNG\r\n\x1a\n" && png.toString("latin1", 12, 16) === "IHDR" && png.readUInt32BE(16) === png.readUInt32BE(20) ? png.readUInt32BE(16) : 0);

export function saveMadeIcons(icon, sizes) {
  const files = madeSizes.map((n) => [n, Buffer.from(String(sizes?.[n] || ""), "base64")]);
  if (typeof icon !== "string" || !icon || files.some(([n, png]) => sizeOf(png) !== n || png.length > 2 * 1024 * 1024)) throw new UserError("The app icons could not be made from this picture.");
  mkdirSync(folder, { recursive: true });
  for (const [n, png] of files) writeFileSync(join(folder, `icon-${n}.png`), png);
  saveSettings({ madeIcons: icon });
}

// The bytes of one size. null: the blog has a picture of its own, and this size was never made from it.
export function appIcon(size) {
  const own = ownIcon();
  if (!own) return iconPng(size, getSettings().iconColor);
  if (getSettings().madeIcons !== own) return null;
  try { return readFileSync(join(folder, `icon-${size}.png`)); } catch { return null; }
}
// An .ico file is a list of PNG files with a small head.
export function favicon() {
  const pngs = [...(ownIcon() ? [] : [iconPng(16, getSettings().iconColor)]), appIcon(32), appIcon(48)];
  if (pngs.includes(null)) return null;
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach((png, i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = png.readUInt32BE(16);
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(png.length, o + 8); head.writeUInt32LE(at, o + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pngs]);
}
// What a phone reads when someone puts the blog on the home screen.
export function manifest() {
  const s = getSettings(), own = ownIcon(), icon = (n, purpose) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose });
  const icons = !own ? [icon(192, "any"), icon(512, "any"), icon(512, "maskable")] : appIcon(512) ? [icon(192, "any"), icon(512, "any")] : [{ src: own, sizes: "any" }];
  return { name: s.title, short_name: s.headerName || s.title, start_url: "/", display: "browser", icons };
}
// For the System group of the Media page
export function appIcons() {
  const own = ownIcon(), list = [];
  const add = (name, bytes, note, uses) => { if (bytes) list.push({ url: `/${name}`, name, size: bytes.length, at: 0, image: true, video: false, app: note, usedBy: uses }); };
  if (!own) add("icon.svg", Buffer.from(iconSvg(getSettings().iconColor)), "Any size", ["Browser tab"]);
  add("favicon.ico", favicon(), "Up to 48 × 48", ["Older browsers"]);
  for (const [n, use] of [[32, "Clear background"], [48, "Clear background"], [180, "iPhone, iPad"], [192, "Android"], [512, "Android"]]) add(`icon-${n}.png`, appIcon(n), `${n} × ${n}`, n > 100 ? [`Home screen, ${use}`] : [use]);
  return list;
}
