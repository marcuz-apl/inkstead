// A small web server helper: routes, bodies, cookies, files and security headers.
import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { isIPv6 } from "node:net";
import { extname } from "node:path";
import { pipeline } from "node:stream";
import { gzipSync } from "node:zlib";
import { imageTypes, videoTypes } from "./content.js";
import { UserError } from "./errors.js";

const csp = (parts) => ({ "content-security-policy": Object.entries({
  "default-src": "'self'", "img-src": "'self' https: data:", "media-src": "'self' https:", "style-src": "'self' 'unsafe-inline'", "script-src": "'self'",
  "object-src": "'none'", "base-uri": "'none'", "form-action": "'self'", "frame-ancestors": "'none'", ...parts }).map(([k, v]) => `${k} ${v}`).join("; ") });
const always = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
// Videos may be embedded in posts from these places.
export const publicHeaders = { ...always, ...csp({ "frame-src": "https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com" }) };
// Code the owner adds in the settings (statistics, for example) needs looser rules to run.
export const looserHeaders = { ...always, ...csp({ "frame-src": "https:", "script-src": "'self' 'unsafe-inline' https:", "style-src": "'self' 'unsafe-inline' https:", "font-src": "'self' https: data:", "connect-src": "'self' https:" }) };
export const adminHeaders = { ...always, ...csp({ "frame-src": "'self' https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com" }), "cache-control": "no-store", "referrer-policy": "same-origin", "x-robots-tag": "noindex" };

export function send(ctx, status, type, body, headers = {}) {
  const { req, res } = ctx;
  let bytes = Buffer.from(body);
  const h = { "content-type": type, ...headers };
  if (status === 200 && h["cache-control"] !== "no-store") {
    h.etag = `W/"${createHash("sha256").update(bytes).digest("base64url").slice(0, 22)}"`;
    if (req.headers["if-none-match"]?.includes(h.etag)) { res.writeHead(304, h).end(); return; }
  }
  if (bytes.length > 1000) {
    h.vary = "accept-encoding";
    if (/\bgzip\b/.test(req.headers["accept-encoding"] || "")) { bytes = gzipSync(bytes); h["content-encoding"] = "gzip"; }
  }
  h["content-length"] = bytes.length;
  res.writeHead(status, h).end(req.method === "HEAD" ? undefined : bytes);
}

// Always relative ("/about/"), never a full address. The blog doesn't need to know whether the
// visitor used http or https, so a proxy that reports the wrong one can't cause a redirect loop.
export const redirect = (ctx, to, status = 303, headers = {}) => ctx.res.writeHead(status, { location: to, "content-length": 0, ...headers }).end();

const textTypes = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };

// trusted: the blog's own CSS and scripts. Anything uploaded is either an image or a download.
export function sendFile(ctx, path, { trusted = false, cache = "public, max-age=3600" } = {}) {
  const { req, res } = ctx;
  let stat;
  try { stat = statSync(path); } catch { return false; }
  if (!stat.isFile()) return false;
  const ext = extname(path).toLowerCase();
  const type = imageTypes[ext] || videoTypes[ext] || (trusted && textTypes[ext]);
  const h = { ...always, "content-type": type || "application/octet-stream", "content-length": stat.size, "cache-control": cache, etag: `"${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}"` };
  if (!type) h["content-disposition"] = "attachment";
  if (!trusted) h["content-security-policy"] = `default-src 'none'; style-src 'unsafe-inline'; ${ext in videoTypes ? "media-src 'self'" : "sandbox"}`; // an SVG can hold scripts
  if (req.headers["if-none-match"] === h.etag) { delete h["content-length"]; res.writeHead(304, h).end(); return true; }
  // Browsers ask for parts of a video, to start at once and to jump. Some play nothing without this.
  h["accept-ranges"] = "bytes";
  const asked = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/), whole = req.headers["if-range"] && req.headers["if-range"] !== h.etag;
  let start = 0, end = stat.size - 1, status = 200;
  if (asked && (asked[1] || asked[2]) && !whole) {
    if (asked[1]) { start = Number(asked[1]); if (asked[2]) end = Math.min(end, Number(asked[2])); } else start = Math.max(0, stat.size - Number(asked[2]));
    if (start > end) { delete h["content-length"]; res.writeHead(416, { ...h, "content-range": `bytes */${stat.size}` }).end(); return true; }
    status = 206; h["content-range"] = `bytes ${start}-${end}/${stat.size}`; h["content-length"] = end - start + 1;
  }
  res.writeHead(status, h);
  if (req.method === "HEAD" || !stat.size) res.end(); else pipeline(createReadStream(path, { start, end }), res, () => {});
  return true;
}

export async function readBody(req, limit) {
  const tooBig = () => new UserError(`That is too large. The limit is ${Math.round(limit / 1024 / 1024)} MB.`, 413);
  if (Number(req.headers["content-length"]) > limit) throw tooBig();
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) throw tooBig();
    parts.push(part);
  }
  return Buffer.concat(parts);
}
export const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readBody(req, 1024 * 1024)).toString("utf8")));
export async function readJson(req) {
  let value;
  try { value = JSON.parse((await readBody(req, 10 * 1024 * 1024)).toString("utf8")); } catch (e) { if (e instanceof UserError) throw e; }
  if (!value || typeof value !== "object") throw new UserError("The request wasn't understood.");
  return value;
}

export const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((c) => c.length === 2));

// One IPv6 connection has a whole network of addresses (its first four groups), so those count as one visitor.
function network(address) {
  const ip = address.replace(/^::ffff:(?=[\d.]+$)/i, "");
  if (!isIPv6(ip)) return ip;
  const [head, tail] = ip.split("::").map((part) => part.split(":").filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

// Who is asking? Behind a proxy or tunnel every visit comes from a private address, so use the
// address the proxy passes on. Only used to slow down password guesses,
// and to limit how many comments and likes come from one place.
export function clientOf(req) {
  const direct = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (!/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(direct)) return network(direct);
  return network(String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]?.split(",").at(-1) || direct).trim().slice(0, 60));
}

// A change must come from this blog's own pages. Only host names are compared, not http or https,
// because the proxy may report the wrong one.
export function fromOwnPage(req, siteUrl) {
  const site = req.headers["sec-fetch-site"];
  if (site) return site === "same-origin";
  let origin;
  try { origin = new URL(req.headers.origin).host; } catch { return false; }
  return [req.headers.host, req.headers["x-forwarded-host"], new URL(siteUrl).host].includes(origin);
}
