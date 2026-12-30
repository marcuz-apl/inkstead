// Reads the emails that Resend received for the blog. It only ever asks for them: nothing is sent, changed or deleted.
// https://resend.com/docs/api-reference/emails/list-received-emails
import { env } from "./config.js";
import { UserError } from "./errors.js";

const home = () => env("RESEND_API_URL") || "https://api.resend.com"; // another address only for the tests
const secure = (url) => { if (new URL(url).protocol !== "https:") throw new UserError("Resend gave an address without encryption, so nothing was asked there."); return url; };

// "skip": this one email can't be read, and asking again won't help.
async function ask(key, path) {
  const res = await fetch(secure(home() + path), { headers: { authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(30_000) });
  const said = await res.json().catch(() => ({}));
  if (res.ok) return said;
  if (said.name === "email_above_quota") throw Object.assign(new UserError("Resend keeps it back, because it came after the limit of your plan was reached."), { skip: true });
  if (res.status === 404) throw Object.assign(new UserError("Resend doesn't have it any more."), { skip: true });
  if (said.name === "restricted_api_key" && /only send/i.test(said.message || "")) throw new UserError("This Resend key can only send emails. Reading the emails that came in needs a key with Full access.");
  if ([400, 401, 403].includes(res.status)) throw new UserError("Resend refused the key. Compare RESEND_API_KEY in the file .env with your keys at resend.com/api-keys.");
  if (res.status === 429) throw new UserError("Resend asked the blog to wait. It tries again in five minutes.");
  throw new UserError(`Resend didn't answer as expected (${res.status}). The blog tries again in five minutes.`);
}

// The newest come first, 100 at a time. All since "start" are needed, since the oldest have to be worked on first.
export async function received(key, start) {
  const found = [];
  for (let after = "", page = 0; page < 50; page++) {
    const { data, has_more: more } = await ask(key, `/emails/receiving?limit=100&start_date=${encodeURIComponent(start)}${after && `&after=${encodeURIComponent(after)}`}`);
    if (!Array.isArray(data)) throw new UserError("Resend didn't answer as expected. The blog tries again in five minutes.");
    found.push(...data);
    if (!more || !data.length) break;
    after = data.at(-1).id;
  }
  return found.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}
export const oneEmail = (key, id) => ask(key, `/emails/receiving/${encodeURIComponent(id)}?html_format=cid`);
// The originals lie at another address than the rest, and a router or virus scanner can block only that one.
async function fetchOriginal(url, options) {
  const { hostname } = new URL(secure(url));
  try { return await fetch(url, { redirect: "error", signal: AbortSignal.timeout(120_000), ...options }); }
  catch (e) {
    const code = e.cause?.code || "";
    throw new UserError(`Resend answered, but the emails themselves can't be downloaded from ${hostname}${/^[A-Z_]{3,40}$/.test(code) ? ` (${code})` : ""}. ${/SSL|TLS|EPROTO|CERT|ALTNAME|ISSUER|SELF_SIGNED/.test(code) ? "Something on your network probably blocks that address, such as the security feature of your router or a virus scanner. Allow it there." : "Your network may block that address, or the connection failed."} Nothing is lost: the blog tries again every five minutes.`);
  }
}

// Tries the newest email too, if there is one. Says whether it did.
export async function tryKey(key) {
  const { data } = await ask(key, "/emails/receiving?limit=1");
  if (!data?.length) return false;
  let url;
  try { url = (await oneEmail(key, data[0].id)).raw?.download_url; } catch (e) { if (!e.skip) throw e; }
  if (!url) return false;
  const res = await fetchOriginal(url, {});
  await res.body?.cancel();
  return res.ok;
}

// The email as it was sent, with everything attached. The address is good for an hour, and the key isn't needed there.
// Gives nothing if it is larger than allowed.
export async function original({ raw }, largest) {
  if (!raw?.download_url) throw Object.assign(new UserError("Resend doesn't have the original of it."), { skip: true });
  const res = await fetchOriginal(raw.download_url);
  if (res.status >= 400 && res.status < 500) throw Object.assign(new UserError(`Resend didn't hand over the original of it (${res.status}).`), { skip: true });
  if (!res.ok) throw new UserError(`Resend didn't hand over an email (${res.status}). The blog tries again in five minutes.`);
  const parts = [];
  let size = 0;
  for await (const part of res.body) { size += part.length; if (size > largest) return null; parts.push(part); }
  return Buffer.concat(parts);
}
