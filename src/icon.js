// The Inkstead icon in any colour. The shapes are files in the theme folder; only their colours are replaced.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { config } from "./config.js";

const parts = (colour) => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
const mix = (colour, white) => parts(colour).map((n) => Math.round(n + (255 - n) * white));
// For dark screens
export const lighter = (colour) => `#${mix(colour, 0.45).map((n) => n.toString(16).padStart(2, "0")).join("")}`;

export function iconSvg(colour) {
  const svg = readFileSync(join(config.themeDir, "icon.svg"), "utf8");
  return colour ? svg.replace("#1d5bb0", colour).replace("#82b4f3", lighter(colour)) : svg;
}

// Phones want a PNG. Its palette runs from the background colour to white, so a new palette is a new colour.
export function iconPng(colour) {
  const png = readFileSync(join(config.themeDir, "icon-180.png"));
  const at = png.indexOf("PLTE");
  if (!colour || at < 0) return png;
  const size = png.readUInt32BE(at - 4);
  for (let i = 0; i < size / 3; i++) png.set(mix(colour, i / (size / 3 - 1)), at + 4 + i * 3);
  png.writeUInt32BE(crc32(png.subarray(at, at + 4 + size)), at + 4 + size);
  return png;
}
