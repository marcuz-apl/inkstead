// npm start
import { createServer } from "node:http";
import { adminRoutes } from "./admin.js";
import { prepareSetup } from "./auth.js";
import { startBackups } from "./backup.js";
import { config } from "./config.js";
import { sync, tidy } from "./content.js";
import { UserError } from "./errors.js";
import { redirect, send } from "./http.js";
import { handOver, startMail } from "./mail.js";
import { notFound, publicRoutes } from "./public.js";

const routes = [...adminRoutes, ["POST", /^\/api\/email$/, handOver], ...publicRoutes];

async function handle(req, res) {
  const ctx = { req, res };
  try {
    try { ctx.url = new URL(`http://blog${req.url.startsWith("/") ? "" : "/"}${req.url}`); decodeURIComponent(ctx.url.pathname); }
    catch { return send(ctx, 400, "text/plain", "Bad address"); }
    const { pathname } = ctx.url;
    sync();
    const method = req.method === "HEAD" ? "GET" : req.method;
    for (const [verb, pattern, run] of routes) {
      const found = verb === method && pathname.match(pattern);
      if (found) return await run(ctx, ...found.slice(1).map((v) => v && decodeURIComponent(v)));
    }
    // /my-post -> /my-post/. The pattern can't start with //, which a browser would read as another site.
    if (method === "GET" && /^\/[^/\\.]+(\/[^/\\.]+)?$/.test(pathname)) return redirect(ctx, `${pathname}/${ctx.url.search}`, 301);
    if (method !== "GET") return send(ctx, 405, "text/plain", "Not allowed", { "cache-control": "no-store" });
    notFound(ctx);
  } catch (e) {
    if (!(e instanceof UserError)) console.error(new Date().toISOString(), req.method, req.url, e);
    if (res.headersSent) return res.destroy();
    send(ctx, e instanceof UserError ? e.status : 500, "text/plain; charset=utf-8", e instanceof UserError ? e.message : "Something went wrong. The details are in the blog's log.", { "cache-control": "no-store" });
  }
}

// Node stops a request after five minutes, which cuts off a video or backup sent over a slow line. The head of a request still has a minute.
export const server = createServer({ requestTimeout: 60 * 60_000, headersTimeout: 60_000 }, handle);
tidy();
server.listen(config.port, config.host, () => {
  const { port } = server.address();
  startMail();
  startBackups();
  const setup = prepareSetup();
  console.log(`Blog:  http://localhost:${port}\nAdmin: http://localhost:${port}/admin`);
  if (setup) console.log(`\nNo admin yet. Open /admin and enter this setup code: ${setup.code}\n(It is also in ${setup.file})\n`);
});
server.on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `Port ${config.port} is already in use. Set PORT to another number.` : e); process.exit(1); });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
