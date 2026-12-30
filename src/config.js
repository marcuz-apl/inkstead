// Where things are. Every value can be changed with an environment variable.
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = (name, fallback) => resolve(process.env[name] || join(root, fallback));

export const appVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

const dataDir = dir("DATA_DIR", "data");

// Posts and media are in data/content, so one folder holds the whole blog. Until version 0.4.2 they were
// in a folder of their own beside it. That one is moved here once; if it can't be moved, it is used where it is.
export function contentHome(data, old, mayMove) {
  const home = join(data, "content");
  if (existsSync(home) || !existsSync(join(old, "posts"))) return home;
  if (!mayMove) return old;
  mkdirSync(data, { recursive: true });
  try { renameSync(old, home); } catch (e) { console.error(`Posts and media stay in ${old} for now, because the folder can't be moved: ${e.message}`); return old; }
  console.log(`Posts and media are now in ${home}`);
  return home;
}

export const config = {
  host: process.env.HOST || "127.0.0.1", // only this computer; use 0.0.0.0 inside Docker
  port: Number(process.env.PORT || 4080),
  dataDir,
  contentDir: process.env.CONTENT_DIR ? dir("CONTENT_DIR") : contentHome(dataDir, join(root, "content"), !process.env.DATA_DIR),
  themeDir: dir("THEME_DIR", "theme"),
  adminDir: join(root, "admin"),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024,
};

for (const d of [config.dataDir, ...["posts", "pages", "images", "files", ".trash"].map((n) => join(config.contentDir, n))]) {
  mkdirSync(d, { recursive: true });
}
