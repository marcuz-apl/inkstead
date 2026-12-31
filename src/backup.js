// Automatic backups: makes the same .zip file as Download backup, at the hour and as often as chosen in the panel.
// They are in data/backups. The oldest are deleted when there are more than chosen.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, statfsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { config } from "./config.js";
import { all, run, transaction } from "./db.js";
import { UserError } from "./errors.js";
import { backups, fingerprint, isBusy, saveCurrent, savedBackups, whileMaking } from "./restore.js";
import { getSettings } from "./settings.js";

const day = 86_400_000, hour = 3_600_000, spare = 200 * 1024 ** 2, largest = 4 * 1024 ** 3 - 64 * 1024 ** 2; // a .zip file of this kind ends at 4 GB
export const rhythms = { off: "Never", day: "Every day", week: "Every week" };
export const keeps = [3, 7, 14, 30];

// The choices and how it went. In a table of its own, so a restore doesn't change them.
const standard = { every: "day", at: "3", keep: "7", slot: "", print: "", file: "", checkedAt: "", triedAt: "", problem: "" };
const read = () => ({ ...standard, ...Object.fromEntries(all("SELECT key, value FROM auto_backup").map((r) => [r.key, r.value])) });
const write = (values) => transaction(() => { for (const [k, v] of Object.entries(values)) run("INSERT INTO auto_backup VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", k, String(v)); });

// Which day's backup it is time for, as a number of days, by the clock of the blog's time zone.
export function slotAt(now, at, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day) / day - (p.hour < at ? 1 : 0);
}
const daysOf = (s) => (s.every === "week" ? 7 : 1);
// A backup missed while the blog was off is made when it runs again. A clock that was set back doesn't stop it.
export const isDue = (s, slot) => s.every !== "off" && (s.slot === "" || slot - s.slot >= daysOf(s) || s.slot - slot > 1);

let running;
export function backUp({ always = false, now = Date.now() } = {}) {
  if (running) return running;
  if (isBusy()) return Promise.resolve(); // a restore is running
  return whileMaking(running = make(always, now).finally(() => { running = undefined; }));
}
async function make(always, now) {
  const s = read(), slot = slotAt(now, Number(s.at), getSettings().timeZone);
  write({ triedAt: now });
  try {
    const print = createHash("sha256").update(fingerprint()).digest("hex");
    // The same blog twice would only push out an older one that is different.
    if (!always && print === s.print && savedBackups("auto").some((b) => b.name === s.file)) return write({ slot, checkedAt: now, problem: "" });
    const size = readdirSync(config.contentDir, { recursive: true, withFileTypes: true }).reduce((n, f) => { try { return n + (f.isFile() ? statSync(join(f.parentPath, f.name)).size : 0); } catch { return n; } }, 0);
    if (size > largest) throw new UserError("The blog is larger than 4 GB, which is too much for one backup file. Copy the folder data instead.");
    mkdirSync(backups, { recursive: true });
    const disk = statfsSync(backups);
    if (disk.bavail * disk.bsize < size + spare) throw new UserError("There isn't enough free space on the disk.");
    const path = await saveCurrent("auto");
    write({ slot, print, file: basename(path), checkedAt: now, problem: "" });
    for (const b of savedBackups("auto").slice(Number(read().keep))) rmSync(join(backups, b.name), { force: true });
  } catch (e) {
    if (!(e instanceof UserError)) console.error("Automatic backup:", e);
    write({ problem: e instanceof UserError ? e.message : `The file could not be written${/^[A-Z_]{3,40}$/.test(e.code || "") ? ` (${e.code})` : ""}. The details are in the blog's log.` });
  }
}

// Looks once a minute. After a problem it tries again an hour later.
export async function turn(now = Date.now()) {
  const s = read();
  if (s.problem && now - s.triedAt < hour && s.triedAt <= now) return;
  if (isDue(s, slotAt(now, Number(s.at), getSettings().timeZone))) await backUp({ now });
}
export function startBackups() {
  // What a blog that was stopped half-way left behind
  try { for (const n of readdirSync(backups)) if (/^inkstead-[a-z-]+-[\d-]+\.zip\.part$/.test(n)) rmSync(join(backups, n), { force: true }); } catch (e) { if (e.code !== "ENOENT") console.error("Automatic backup:", e.message); }
  setInterval(() => turn().catch((e) => console.error("Automatic backup:", e)), 60_000).unref();
}

// ---- For the settings page ------------------------------------------------

export function backupState(now = Date.now()) {
  const s = read(), at = Number(s.at), list = savedBackups("auto"), slot = slotAt(now, at, getSettings().timeZone);
  // Written as a clock on the wall of the blog's time zone, so it is formatted without another one.
  const next = s.every !== "off" && !isDue(s, slot) && new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format((Number(s.slot) + daysOf(s)) * day + at * hour);
  return { every: s.every, at, keep: Number(s.keep), rhythms, keeps, hours: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`), list, running: !!running, problem: s.problem, next, same: !!list[0] && s.checkedAt - list[0].at > hour };
}
export function saveBackupChoices(form) {
  const has = (list, v) => list.map(String).includes(v);
  write({ ...(has(Object.keys(rhythms), form.every) && { every: form.every }), ...(has([...Array(24).keys()], form.at) && { at: form.at }), ...(has(keeps, form.keep) && { keep: form.keep }) });
}
// A large blog takes longer than a browser or tunnel waits, so the page comes back meanwhile.
export async function backUpNow() {
  const work = backUp({ always: true });
  await Promise.race([work, new Promise((ok) => setTimeout(ok, 15_000).unref())]);
}
