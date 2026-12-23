import { encoder, hex, readRequestText, sha256Hex } from "./http.mjs";

export const cookieName = "__Host-enduro-admin";
export const browserCookieName = "__Host-enduro-site-admin";
export const adminSeconds = 12 * 60 * 60;
export const siteSessionSeconds = 60 * 60;
export const cookieAttributes = "Path=/; HttpOnly; Secure; SameSite=Lax";
export const browserCookieAttributes = "Path=/; HttpOnly; Secure; SameSite=None; Partitioned";
export const browserProofPattern = /^[a-f0-9]{64}$/;
export const saltedPassword = /^pbkdf2-sha256:([a-f0-9]{32}):([a-f0-9]{64})$/;

function signingKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// Related signed tokens share a random identifier. Only validated tokens
// may supply it for renewal or revocation.
export const sessionId = (token) => token.split(".").at(-2);

export async function createSession(
  secret,
  lifetime = adminSeconds,
  prefix = "",
  nonce = hex(crypto.getRandomValues(new Uint8Array(16))),
) {
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  const payload = `${prefix}${expires}.${nonce}`;
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(payload));
  return { token: `${payload}.${hex(signature)}`, expiresAt: expires * 1000 };
}

export async function createAdminCookie(secret) {
  const { token } = await createSession(secret, adminSeconds);
  return `${cookieName}=${token}; Max-Age=${adminSeconds}; ${cookieAttributes}`;
}

export async function getSessionExpiry(token, secret, prefix = "", now = Date.now()) {
  if (!token.startsWith(prefix)) return 0;
  const match = /^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token.slice(prefix.length));
  if (!match || Number(match[1]) <= Math.floor(now / 1000)) return 0;
  const signature = Uint8Array.from(match[3].match(/../g), (byte) => Number.parseInt(byte, 16));
  const valid = await crypto.subtle.verify("HMAC", await signingKey(secret), signature, encoder.encode(`${prefix}${match[1]}.${match[2]}`));
  return valid ? Number(match[1]) * 1000 : 0;
}

export async function passwordMatches(password, expected) {
  const match = saltedPassword.exec(expected);
  let actual;
  if (match) {
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    actual = hex(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encoder.encode(match[1]), iterations: 100000, hash: "SHA-256" }, key, 256));
    expected = match[2];
  } else {
    actual = hex(await crypto.subtle.digest("SHA-256", encoder.encode(password)));
  }
  if (actual.length !== expected.length) return false;
  let different = 0;
  for (let index = 0; index < actual.length; index += 1) {
    different |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return different === 0;
}

export async function adminControl(env, control, options = {}) {
  const res = await env.RIDERS.getByName("community").fetch("https://riders/", {
    method: "POST",
    body: JSON.stringify({ adminControl: control, ...options }),
  });
  if (!res.ok) throw new Error("Проверка сессии недоступна");
  return res.json();
}

// TOTP, RFC 6238. Use a 160-bit Base32 secret. Claim the step atomically across both forms.
export async function verifyOwnerCode(env, code) {
  const secret = env.ADMIN_TOTP_BASE32;
  if (!env.RIDERS || !/^[A-Z2-7]{32}$/.test(secret) || !/^\d{6}$/.test(code)) return false;
  const bits = [...secret].map((ch) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0")).join("");
  const raw = Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now, now - 1, now + 1]) {
    const counter = new DataView(new ArrayBuffer(8));
    counter.setBigUint64(0, BigInt(step));
    const hash = new DataView(await crypto.subtle.sign("HMAC", key, counter));
    const value = (hash.getUint32(hash.getUint8(19) & 15) & 0x7fffffff) % 1000000;
    if (value === Number(code)) return (await adminControl(env, "otp", { data: { step } })).allowed;
  }
  return false;
}

export async function checkCredentials(request, account, passwordDigest, env) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  if (env.RIDERS && !(await adminControl(env, "attempt", { ip })).allowed) return 429;
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return 415;
  const body = await readRequestText(request, 4096);
  if (body === null) return 413;
  const form = new URLSearchParams(body);
  const identifier = (form.get("username") || "").trim().toLowerCase();
  const validPassword = await passwordMatches(form.get("password") || "", passwordDigest);
  if (!validPassword || (identifier !== account.email && identifier !== account.nick.toLowerCase())) return 401;
  if (env.ADMIN_TOTP_BASE32 != null && !(await verifyOwnerCode(env, form.get("otp") || ""))) return 401;
  return 200;
}

export async function linkedExpiry(token, secret, prefix, env, revoke = false) {
  const expiry = await getSessionExpiry(token, secret, prefix);
  if (!expiry || expiry > Date.now() + adminSeconds * 1000) return 0;
  if (!env.RIDERS) return expiry;
  const { revoked } = await adminControl(env, revoke ? "revoke" : "check", {
    token: sessionId(token),
    data: { expires: Date.now() + (adminSeconds + 90) * 1000 },
  });
  return revoked ? 0 : expiry;
}

// This signature authorizes revocation only, never login or session renewal.
export async function logoutProof(secret, token) {
  return (await createSession(secret, adminSeconds, "logout.", sessionId(token))).token;
}

// A top-level POST sets the first-party cookie even with partitioned browser storage.
export async function adminTicket(secret, token, expiresAt, target) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const prefix = `handoff.${target}.${expiresAt}.${salt}.`;
  return (await createSession(secret, 60, prefix, sessionId(token))).token;
}

export async function redeemConnection(env, code, expiresAt) {
  if (!env.COVER_HISTORY) return false;
  const digest = await sha256Hex(code);
  const redemption = await env.COVER_HISTORY.getByName("site-admin-connections").fetch(
    new Request("https://internal/redeem-site-connection", {
      method: "POST",
      body: JSON.stringify({ digest, expiresAt }),
    }),
  );
  return redemption.ok;
}
