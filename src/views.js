// Counts page views per day. No cookies, no addresses, nothing about the visitor is kept.
import { all, run } from "./db.js";
import { getSettings } from "./settings.js";

const machines = /bot|crawl|spider|slurp|preview|monitor|uptime|curl|wget|python|node|go-http|java\/|headless|lighthouse|facebookexternalhit|feed/i;
const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: getSettings().timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);

// slug "" is the home page.
export function countView(req, slug) {
  if (getSettings().countViews === "no") return;
  const agent = req.headers["user-agent"] || "";
  if (req.method !== "GET" || !agent || machines.test(agent) || /prefetch|prerender/.test(`${req.headers["sec-purpose"]} ${req.headers.purpose}`)) return;
  run("INSERT INTO views VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1", dayOf(Date.now()), slug);
}

export function viewReport(days = 30) {
  const list = Array.from({ length: days }, (_, i) => dayOf(Date.now() - (days - 1 - i) * 86_400_000));
  const perDay = new Map(all("SELECT day, sum(n) AS n FROM views WHERE day >= ? GROUP BY day", list[0]).map((r) => [r.day, r.n]));
  const counts = list.map((day) => ({ day, n: perDay.get(day) || 0 }));
  const before = all("SELECT sum(n) AS n FROM views WHERE day >= ? AND day < ?", dayOf(Date.now() - (2 * days - 1) * 86_400_000), list[0])[0].n || 0;
  const sum = (part) => part.reduce((t, d) => t + d.n, 0);
  const total = sum(counts);
  return {
    days, change: before ? Math.round(100 * (total - before) / before) : total ? null : 0, // null: nothing to compare with
    counts, max: Math.max(1, ...counts.map((d) => d.n)), today: counts.at(-1).n, total,
    top: all("SELECT slug, sum(n) AS n FROM views WHERE day >= ? AND slug <> '' GROUP BY slug ORDER BY n DESC LIMIT 8", list[0]),
  };
}
export const viewsBySlug = () => new Map(all("SELECT slug, sum(n) AS n FROM views GROUP BY slug").map((r) => [r.slug, r.n]));
