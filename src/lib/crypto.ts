const encoder = new TextEncoder();
const PBKDF2_ITERATIONS = 100_000;
export const SESSION_TTL_SEC = 60 * 60 * 24 * 14; // 14 days

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array | null {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Bytes(text: string): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return new Uint8Array(buf);
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await sha256Bytes(String(text || "")));
}

export async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  const subtleWithTimingSafe = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: BufferSource, b: BufferSource) => boolean;
  };
  if (typeof subtleWithTimingSafe.timingSafeEqual === "function") {
    return subtleWithTimingSafe.timingSafeEqual(ha, hb);
  }
  let diff = 0;
  for (let i = 0; i < ha.length; i++) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0;
}

export function generateHexToken(byteLen = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLen));
  return toHex(bytes);
}

export function generateUrlSafeToken(byteLen = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLen));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function generateId(prefix: string): string {
  return `${prefix}_${generateHexToken(12)}`;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(password || "")),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iters = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(iters) || iters < 1000 || iters > 200_000) return false;
  const salt = fromHex(parts[2]);
  if (!salt || salt.length < 8) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(password || "")),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iters },
    key,
    256
  );
  return timingSafeEqualStr(toHex(new Uint8Array(bits)), parts[3]);
}

export function getSaltTag(passwordHash: string): string {
  return String(passwordHash || "").split("$")[2]?.slice(0, 12) || "";
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(new Uint8Array(sig));
}

export interface SessionCookiePayload {
  uid: string;
  tid: string;
  tv: number;
  st: string;
  exp: number;
}

export async function signSessionCookie(
  secret: string,
  payload: Omit<SessionCookiePayload, "exp">,
  ttlSec = SESSION_TTL_SEC
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const full: SessionCookiePayload = { ...payload, exp };
  const raw = JSON.stringify(full);
  const b64 = btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const sig = await hmacHex(secret, `plantpals:v1:${b64}`);
  return `${b64}.${sig}`;
}

export async function verifySessionCookie(
  secret: string,
  token: string | null | undefined
): Promise<SessionCookiePayload | null> {
  if (!secret || !token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = await hmacHex(secret, `plantpals:v1:${b64}`);
  if (!(await timingSafeEqualStr(sig, expectedSig))) return null;
  try {
    const padded = b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded)) as SessionCookiePayload;
    if (!parsed || typeof parsed.uid !== "string" || typeof parsed.tid !== "string") return null;
    if (!Number.isFinite(parsed.exp) || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}
