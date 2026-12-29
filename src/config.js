// Where things are. Every value can be changed with an environment variable.
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { mkdirSync, readFileSync } from "node:fs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = (name, fallback) => resolve(process.env[name] || join(root, fallback));

export const appVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

export const config = {
  host: process.env.HOST || "127.0.0.1", // only this computer; use 0.0.0.0 inside Docker
  port: Number(process.env.PORT || 4400),
  contentDir: dir("CONTENT_DIR", "content"),
  dataDir: dir("DATA_DIR", "data"),
  themeDir: dir("THEME_DIR", "theme"),
  adminDir: join(root, "admin"),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024,
};

for (const d of [config.dataDir, ...["posts", "pages", "images", "files", ".trash"].map((n) => join(config.contentDir, n))]) {
  mkdirSync(d, { recursive: true });
}
