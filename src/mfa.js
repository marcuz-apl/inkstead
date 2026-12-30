// Two-step sign-in: six-digit codes from an authenticator app (TOTP, RFC 6238) and recovery codes.
import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import qrcode from "qrcode-generator";
import { get, run, transaction } from "./db.js";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; // base32, as authenticator apps expect
const toBase32 = (bytes) => [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("").match(/.{1,5}/g).map((five) => alphabet[parseInt(five.padEnd(5, "0"), 2)]).join("");
const fromBase32 = (text) => Buffer.from([...text].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g).map((eight) => parseInt(eight, 2)));

export const newSecret = () => toBase32(randomBytes(20));
export const stepAt = (ms) => Math.floor(ms / 30_000);
export function codeAt(secret, step) {
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(count).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
// The step a code belongs to, or null. One step early or late is fine, since clocks differ a little.
export function matchingStep(secret, code, after = 0) {
  const now = stepAt(Date.now()), typed = String(code).replace(/\s/g, "");
  return [now, now - 1, now + 1].find((step) => step > after && codeAt(secret, step) === typed) ?? null;
}

export function qrSvg(secret, account, issuer) {
  const name = (text) => encodeURIComponent(text.replaceAll(":", " "));
  const qr = qrcode(0, "M");
  qr.addData(`otpauth://totp/${name(issuer)}:${name(account)}?secret=${secret}&issuer=${name(issuer)}&algorithm=SHA1&digits=6&period=30`);
  qr.make();
  const n = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  // Always black on white with a white edge, also on dark screens: scanners need it.
  return `<svg class="qr" role="img" aria-label="QR code for your authenticator app" viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="#000" d="${path}"/></svg>`;
}

// ---- Recovery codes: each works once. Only their hashes are kept. ----------

const clean = (code) => String(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
const hash = (code) => createHash("sha256").update(clean(code)).digest("hex");

export function newRecoveryCodes(userId) {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const five = () => Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join("");
  const codes = Array.from({ length: 10 }, () => `${five()}-${five()}`);
  transaction(() => {
    run("DELETE FROM recovery_codes WHERE user_id = ?", userId);
    for (const code of codes) run("INSERT INTO recovery_codes VALUES (?, ?)", userId, hash(code));
  });
  return codes;
}
export const recoveryCodesLeft = (userId) => get("SELECT count(*) AS n FROM recovery_codes WHERE user_id = ?", userId).n;
export const useRecoveryCode = (userId, code) => run("DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?", userId, hash(code)).changes > 0;

// ---- The link between an account and a phone ------------------------------

// False when the same code was used a moment ago, by this person or by someone looking on.
export const useCode = (user, code) => {
  const step = matchingStep(user.totp_secret, code, user.totp_step);
  return step !== null && run("UPDATE users SET totp_step = ? WHERE id = ? AND totp_step < ?", step, user.id, step).changes > 0;
};
export function link(userId, secret, step) { run("UPDATE users SET totp_secret = ?, totp_step = ? WHERE id = ?", secret, step, userId); }
export function unlink(userId) {
  run("UPDATE users SET totp_secret = '', totp_step = 0 WHERE id = ?", userId);
  run("DELETE FROM recovery_codes WHERE user_id = ?", userId);
}
