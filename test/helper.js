// Starts the real server on a free port with its own empty folders.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A free port. fetch refuses a few low ones that are known for other uses.
const freePort = async () => {
  for (;;) {
    const server = createServer();
    const port = await new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port)));
    await new Promise((ok) => server.close(ok));
    if (port > 10080) return port;
  }
};

export const password = "test only password 1";
export async function start(files = {}, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "inkstead-"));
  // Posts are found by name alone, in whichever month they are.
  const where = (name) => {
    const [folder, ...rest] = name.split("/"), home = join(dir, "data", "content");
    if (folder !== "posts" || rest.length !== 1 || !existsSync(join(home, "posts"))) return join(home, name);
    const found = readdirSync(join(home, "posts"), { recursive: true, withFileTypes: true }).find((f) => f.name === rest[0]);
    return found ? join(found.parentPath, found.name) : join(home, name);
  };
  const put = (name, text) => { const p = where(name); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, text); };
  for (const [name, text] of Object.entries(files)) put(name, text);
  const child = spawn(process.execPath, ["src/server.js"], { env: { ...process.env, PORT: String(await freePort()), HOST: "127.0.0.1", DATA_DIR: join(dir, "data"), CONTENT_DIR: "", ENV_FILE: join(dir, ".env"), RESEND_API_KEY: "", CLOUDFLARE_EMAIL_KEY: "", ...env } });
  let log = "";
  child.stderr.on("data", (d) => (log += d));
  const base = await new Promise((ok, fail) => {
    child.stdout.on("data", (d) => { log += d; const m = log.match(/Blog:\s+http:\/\/localhost:(\d+)/); if (m) ok(`http://127.0.0.1:${m[1]}`); });
    child.on("exit", () => fail(new Error(log)));
  });
  const origin = "https://inkstead.alfazen.org"; // the default web address
  const blog = {
    dir, base, put, where, log: () => log, cookie: "",
    read: (name) => readFileSync(where(name), "utf8"),
    code: () => readFileSync(join(dir, "data", "setup-code.txt"), "utf8").trim(),
    get: (path, headers = {}) => fetch(base + path, { redirect: "manual", headers: { cookie: blog.cookie, ...headers } }),
    post: (path, body, headers = {}) => fetch(base + path, { method: "POST", redirect: "manual", body, headers: { cookie: blog.cookie, origin, ...headers } }),
    form: (path, values, headers) => blog.post(path, new URLSearchParams(values), headers),
    save: async (kind, values) => { const r = await blog.post(`/admin/api/save/${kind}`, JSON.stringify(values)); return { status: r.status, ...(await r.json()) }; },
    take: (res) => { blog.cookie = res.headers.get("set-cookie")?.split(";")[0] || ""; return res; },
    setup: async () => blog.take(await blog.form("/admin/setup", { code: blog.code(), username: "tester", password, again: password })),
    stop: async () => { const gone = new Promise((r) => child.once("exit", r)); child.kill(); await gone; rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); },
  };
  return blog;
}
