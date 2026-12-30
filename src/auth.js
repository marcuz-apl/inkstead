// The admin sign-in. There is no default password: until an admin exists, the only way in is
// a one-time code that is written on this computer, never shown on the web.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { all, get, run, transaction } from "./db.js";
import { UserError } from "./errors.js";
import * as mfa from "./mfa.js";
import { getSettings, saveSettings } from "./settings.js";

const minute = 60_000, day = 24 * 60 * minute;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a), "hex"), Buffer.from(sha(b), "hex"));

// ---- Passwords ------------------------------------------------------------

const cost = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let hashing = 0;
async function derive(password, salt, own) {
  // Hashing is slow on purpose. A flood of sign-in tries must not use up the whole machine.
  // Two places are kept free for the owner's own devices.
  if (hashing >= (own ? 6 : 4)) throw new UserError("Too many sign-in tries at the moment. Wait a few seconds and try again.", 429);
  hashing++;
  try { return await new Promise((ok, fail) => scrypt(password.normalize("NFKC"), salt, 32, cost, (e, key) => (e ? fail(e) : ok(key)))); }
  finally { hashing--; }
}
async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString("base64url")}.${(await derive(password, salt)).toString("base64url")}`;
}
async function checkPassword(password, stored, own) {
  const [salt, key] = stored.split(".").map((s) => Buffer.from(s, "base64url"));
  return timingSafeEqual(await derive(password, salt, own), key);
}
const nobody = `${randomBytes(16).toString("base64url")}.${randomBytes(32).toString("base64url")}`;

function checkNewPassword(password, username = "") {
  if (typeof password !== "string" || password.length < 12) throw new UserError("The password needs at least 12 characters. A few random words work well.");
  if (password.length > 200) throw new UserError("The password can have at most 200 characters.");
  if (new Set(password.toLowerCase()).size < 5 || (username && password.toLowerCase() === username.toLowerCase())) throw new UserError("That password is too easy to guess.");
}

// ---- Slowing down guesses -------------------------------------------------
// 8 wrong tries per visitor and 100 overall in 15 minutes. The 100 don't count for someone already signed in, nor for a
// device that has signed in before ("own"), so strangers can't lock the owner out. Such a device has 8 tries of its own.

function checkTries(client, own) {
  const since = Date.now() - 15 * minute;
  run("DELETE FROM failures WHERE at < ?", since);
  const mine = get("SELECT count(*) AS n FROM failures WHERE client = ?", client).n;
  const everyone = get("SELECT count(*) AS n FROM failures").n;
  if (mine >= 8 || (!own && everyone >= 100)) throw new UserError("Too many wrong tries. Wait 15 minutes and try again.", 429);
}
// Counted before the slow check, so tries sent at the same moment can't slip past the limit.
const countTry = (client, own) => { checkTries(client, own); return run("INSERT INTO failures VALUES (?, ?)", client, Date.now()).lastInsertRowid; };

// The browser keeps a random token after each complete sign-in. It opens nothing: password and code are still needed.
const ownDevice = (token, userId) => (token && userId && get("SELECT 1 FROM devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?", sha(token), userId, Date.now()) ? `device ${sha(token)}` : "");
function rememberDevice(userId, old) {
  const token = randomBytes(32).toString("base64url");
  run("DELETE FROM devices WHERE expires_at < ? OR token_hash = ?", Date.now(), sha(old || ""));
  run("INSERT INTO devices VALUES (?, ?, ?)", sha(token), userId, Date.now() + 365 * day);
  run("DELETE FROM devices WHERE user_id = ? AND token_hash NOT IN (SELECT token_hash FROM devices WHERE user_id = ? ORDER BY expires_at DESC LIMIT 20)", userId, userId);
  return token;
}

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

export async function signIn({ username = "", password = "", client, device }) {
  const user = get("SELECT * FROM users WHERE username = ?", username.trim()), own = ownDevice(device, user?.id);
  if (own) client = own;
  const attempt = countTry(client, own);
  let good;
  try { good = await checkPassword(password.slice(0, 1000), user?.password || nobody, own); }
  catch (e) { run("DELETE FROM failures WHERE rowid = ?", attempt); throw e; }
  if (!user || !good) throw new UserError("The user name or password isn't right.", 401);
  if (user.totp_secret) { // Not in yet, so earlier wrong tries still count.
    run("DELETE FROM failures WHERE rowid = ?", attempt);
    return { userId: user.id, needsCode: true };
  }
  run("DELETE FROM failures WHERE client = ?", client);
  return { userId: user.id, needsCode: false };
}

// Between the password and the code. Kept in memory only: after a restart, people start again.
const tickets = new Map();
// It stands for the password and phone of that moment. If either changes, also from the command line, it is worth nothing.
const signInNow = (userId) => { const user = get("SELECT password, totp_secret FROM users WHERE id = ?", userId); return user && sha(`${user.password} ${user.totp_secret}`); };
export function startTicket(userId, extra) {
  for (const [key, t] of tickets) if (t.expires < Date.now()) tickets.delete(key);
  const key = randomBytes(32).toString("base64url");
  tickets.set(key, { ...extra, userId, signIn: signInNow(userId), expires: Date.now() + 10 * minute });
  return key;
}
export const findTicket = (key) => { const t = tickets.get(key); return t && t.expires > Date.now() && t.signIn === signInNow(t.userId) ? t : null; };

export function finishSignIn(key, { code = "", recovery = "", client, device }) {
  const ticket = findTicket(key), user = ticket && get("SELECT * FROM users WHERE id = ?", ticket.userId);
  if (!user) throw new UserError("That took too long. Sign in again.", 401);
  // Wrong codes also count per account, so using many addresses doesn't help to guess one.
  const account = `account ${user.id}`;
  const own = ownDevice(device, user.id);
  if (own) countTry(client = own, own);
  else { checkTries(account); countTry(client); countTry(account); }
  if (!(recovery ? mfa.useRecoveryCode(user.id, recovery) : mfa.useCode(user, code))) {
    throw new UserError(recovery ? "That recovery code isn't right, or it was used before." : "That code isn't right. Enter the one the app shows now. Each code works once.", 401);
  }
  run("DELETE FROM failures WHERE client IN (?, ?)", client, account);
  tickets.delete(key);
  return ticket;
}

export function startSession(userId, { remember, device, known }) {
  const token = randomBytes(32).toString("base64url"), own = rememberDevice(userId, known);
  const life = remember ? 30 * day : 12 * 60 * minute;
  run("DELETE FROM sessions WHERE expires_at < ?", Date.now());
  run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, device, own_device) VALUES (?, ?, ?, ?, ?, ?)", sha(token), userId, Date.now(), Date.now() + life, device.slice(0, 200), sha(own));
  return { token, own, maxAge: remember ? life / 1000 : null };
}
export const findSession = (token) => token &&
  get("SELECT s.token_hash AS id, s.user_id AS userId, u.username, u.totp_secret <> '' AS mfa FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?", sha(token), Date.now());
export const sessions = (userId) => all("SELECT * FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC", userId, Date.now());
export const endSession = (id) => run("DELETE FROM sessions WHERE token_hash = ?", id);
export function endOtherSessions(userId, keep) {
  run("DELETE FROM devices WHERE user_id = ? AND token_hash NOT IN (SELECT own_device FROM sessions WHERE token_hash = ?)", userId, keep);
  run("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", userId, keep);
}

// Asked again before a change to the sign-in, in case someone finds the panel left open.
async function confirmPassword(session, current, client) {
  const attempt = countTry(client, true);
  const user = get("SELECT * FROM users WHERE id = ?", session.userId);
  if (!(await checkPassword(current.slice(0, 1000), user.password, true))) throw new UserError("The current password isn't right.", 403);
  run("DELETE FROM failures WHERE rowid = ?", attempt);
  return user;
}

export async function changePassword(session, { current = "", password = "" }, client) {
  const user = await confirmPassword(session, current, client);
  checkNewPassword(password, user.username);
  run("UPDATE users SET password = ? WHERE id = ?", await hashPassword(password), user.id);
  endOtherSessions(user.id, session.id);
}

// ---- Two-step sign-in -----------------------------------------------------

export const mfaRequired = () => getSettings().requireMfa === "yes";
export const mustSetUpMfa = (session) => mfaRequired() && !session.mfa;
export const recoveryCodesLeft = (session) => mfa.recoveryCodesLeft(session.userId);

// The new key belongs to this session and counts for nothing until a code from the app proves the link.
export function mfaSetup(session) {
  let secret = get("SELECT new_secret FROM sessions WHERE token_hash = ?", session.id).new_secret;
  if (!secret) run("UPDATE sessions SET new_secret = ? WHERE token_hash = ?", secret = mfa.newSecret(), session.id);
  return { key: secret.match(/.{4}/g).join(" "), qr: mfa.qrSvg(secret, session.username, getSettings().title) };
}
export async function turnOnMfa(session, { code = "", current = "" }, client) {
  const user = await confirmPassword(session, current, client);
  if (user.totp_secret) throw new UserError("Two-step sign-in is already on.");
  const secret = get("SELECT new_secret FROM sessions WHERE token_hash = ?", session.id)?.new_secret;
  const step = secret ? mfa.matchingStep(secret, code) : null;
  if (step === null) throw new UserError("That code isn't right. Enter the one the app shows now. If it keeps failing, check that the clocks of the phone and of the blog's computer are right.");
  mfa.link(user.id, secret, step);
  run("UPDATE sessions SET new_secret = '' WHERE user_id = ?", user.id);
  endOtherSessions(user.id, session.id); // they got in with a password alone
  return mfa.newRecoveryCodes(user.id);
}
export async function renewRecoveryCodes(session, { current = "" }, client) {
  const user = await confirmPassword(session, current, client);
  if (!user.totp_secret) throw new UserError("Two-step sign-in is off.");
  return mfa.newRecoveryCodes(user.id);
}
export async function turnOffMfa(session, { current = "" }, client) {
  if (mfaRequired()) throw new UserError("Two-step sign-in is required for everyone. Turn that off first.");
  mfa.unlink((await confirmPassword(session, current, client)).id);
}
// A lost phone: unlink it, and sign out everything else in case the phone was signed in.
export async function revokeMfa(session, { current = "" }, client) {
  const user = await confirmPassword(session, current, client);
  mfa.unlink(user.id);
  endOtherSessions(user.id, session.id);
}
export async function requireMfa(session, { required = "", current = "" }, client) {
  await confirmPassword(session, current, client);
  saveSettings({ requireMfa: required === "yes" ? "yes" : "" });
}
// Used by "npm run reset-mfa", for someone who can't sign in any more.
export function revokeEveryone() {
  for (const { id } of all("SELECT id FROM users")) mfa.unlink(id);
  run("DELETE FROM sessions");
  run("DELETE FROM devices");
  run("DELETE FROM failures");
}

// Used by "npm run reset-password": removes the sign-in, so the setup page opens again with a new code.
export function forgetAdmin() {
  run("DELETE FROM users");
  run("DELETE FROM failures");
  return prepareSetup();
}
