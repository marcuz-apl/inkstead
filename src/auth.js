// The admin sign-in. There is no default password: until an admin exists, the only way in is
// a one-time code that is written on this computer, never shown on the web.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";

const minute = 60_000, day = 24 * 60 * minute;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a), "hex"), Buffer.from(sha(b), "hex"));

// ---- Passwords ------------------------------------------------------------

const cost = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let hashing = 0;
async function derive(password, salt) {
  // Hashing is slow on purpose. A flood of sign-in tries must not use up the whole machine.
  if (hashing >= 4) throw new UserError("Too many sign-in tries at the moment. Wait a few seconds and try again.", 429);
  hashing++;
  try { return await new Promise((ok, fail) => scrypt(password.normalize("NFKC"), salt, 32, cost, (e, key) => (e ? fail(e) : ok(key)))); }
  finally { hashing--; }
}
async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString("base64url")}.${(await derive(password, salt)).toString("base64url")}`;
}
async function checkPassword(password, stored) {
  const [salt, key] = stored.split(".").map((s) => Buffer.from(s, "base64url"));
  return timingSafeEqual(await derive(password, salt), key);
}
const nobody = `${randomBytes(16).toString("base64url")}.${randomBytes(32).toString("base64url")}`;

export function checkNewPassword(password, username = "") {
  if (typeof password !== "string" || password.length < 12) throw new UserError("The password needs at least 12 characters. A few random words work well.");
  if (password.length > 200) throw new UserError("The password can have at most 200 characters.");
  if (new Set(password.toLowerCase()).size < 5 || (username && password.toLowerCase() === username.toLowerCase())) throw new UserError("That password is too easy to guess.");
}

// ---- Slowing down guesses -------------------------------------------------
// 8 wrong tries per visitor and 100 overall in 15 minutes. Someone already signed in is not affected.

function checkTries(client) {
  const since = Date.now() - 15 * minute;
  run("DELETE FROM failures WHERE at < ?", since);
  const mine = get("SELECT count(*) AS n FROM failures WHERE client = ?", client).n;
  const everyone = get("SELECT count(*) AS n FROM failures").n;
  if (mine >= 8 || everyone >= 100) throw new UserError("Too many wrong tries. Wait 15 minutes and try again.", 429);
}
// Counted before the slow check, so tries sent at the same moment can't slip past the limit.
const countTry = (client) => { checkTries(client); return run("INSERT INTO failures VALUES (?, ?)", client, Date.now()).lastInsertRowid; };

// ---- First admin ----------------------------------------------------------

const codeFile = join(config.dataDir, "setup-code.txt");
export const hasAdmin = () => !!get("SELECT 1 FROM users LIMIT 1");

export function prepareSetup() {
  if (hasAdmin()) { rmSync(codeFile, { force: true }); return null; }
  let code = existsSync(codeFile) ? readFileSync(codeFile, "utf8").trim() : "";
  if (code.length < 19) {
    const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    code = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join("")).join("-");
    writeFileSync(codeFile, code + "\n", { mode: 0o600 });
  }
  return { code, file: codeFile };
}

export async function createAdmin({ code = "", username = "", password = "", client }) {
  if (hasAdmin()) throw new UserError("The admin already exists. Sign in instead.", 403);
  const attempt = countTry(client);
  if (!same(code.trim().toUpperCase(), prepareSetup().code)) throw new UserError("That setup code isn't right.", 403);
  run("DELETE FROM failures WHERE rowid = ?", attempt);
  username = username.trim();
  if (!/^[\p{L}\p{N}._@-]{2,60}$/u.test(username)) throw new UserError("The user name needs 2 to 60 letters or numbers, without spaces.");
  checkNewPassword(password, username);
  const hash = await hashPassword(password);
  const id = transaction(() => {
    if (hasAdmin()) throw new UserError("The admin already exists. Sign in instead.", 403);
    return run("INSERT INTO users (username, password, created_at) VALUES (?, ?, ?)", username, hash, Date.now()).lastInsertRowid;
  });
  rmSync(codeFile, { force: true });
  return id;
}

// ---- Signing in -----------------------------------------------------------

export async function signIn({ username = "", password = "", client }) {
  const attempt = countTry(client);
  const user = get("SELECT * FROM users WHERE username = ?", username.trim());
  let good;
  try { good = await checkPassword(password.slice(0, 1000), user?.password || nobody); }
  catch (e) { run("DELETE FROM failures WHERE rowid = ?", attempt); throw e; }
  if (!user || !good) throw new UserError("The user name or password isn't right.", 401);
  run("DELETE FROM failures WHERE client = ?", client);
  return user.id;
}

export function startSession(userId, { remember, device }) {
  const token = randomBytes(32).toString("base64url");
  const life = remember ? 30 * day : 12 * 60 * minute;
  run("DELETE FROM sessions WHERE expires_at < ?", Date.now());
  run("INSERT INTO sessions VALUES (?, ?, ?, ?, ?)", sha(token), userId, Date.now(), Date.now() + life, device.slice(0, 200));
  return { token, maxAge: remember ? life / 1000 : null };
}
export const findSession = (token) => token &&
  get("SELECT s.token_hash AS id, s.user_id AS userId, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?", sha(token), Date.now());
export const sessions = (userId) => all("SELECT * FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC", userId, Date.now());
export const endSession = (id) => run("DELETE FROM sessions WHERE token_hash = ?", id);
export const endOtherSessions = (userId, keep) => run("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", userId, keep);

export async function changePassword(session, { current = "", password = "" }, client) {
  const attempt = countTry(client);
  const user = get("SELECT * FROM users WHERE id = ?", session.userId);
  if (!(await checkPassword(current, user.password))) throw new UserError("The current password isn't right.", 403);
  run("DELETE FROM failures WHERE rowid = ?", attempt);
  checkNewPassword(password, user.username);
  run("UPDATE users SET password = ? WHERE id = ?", await hashPassword(password), user.id);
  endOtherSessions(user.id, session.id);
}

// Used by "npm run reset-password": removes the sign-in, so the setup page opens again with a new code.
export function forgetAdmin() {
  run("DELETE FROM users");
  run("DELETE FROM failures");
  return prepareSetup();
}
