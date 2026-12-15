import type { Env } from "../types.js";

export const COOKIE_NAME = "plantpals_session";
const encoder = new TextEncoder();

export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  const bytes = encoder.encode(JSON.stringify(data));
  return new Response(bytes, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": String(bytes.byteLength),
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function errorResponse(
  detail: string,
  status = 400,
  extraHeaders: Record<string, string> = {}
): Response {
  return jsonResponse({ detail, error: detail }, status, extraHeaders);
}

export function parseCookie(request: Request, name: string): string | null {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export function buildSessionCookie(value: string, secure = true, clear = false): string {
  const maxAge = clear ? 0 : 60 * 60 * 24 * 14;
  const val = clear ? "" : value;
  const secAttr = secure ? "; Secure" : "";
  return `${COOKIE_NAME}=${val}; Path=/; Max-Age=${maxAge}; HttpOnly${secAttr}; SameSite=Lax`;
}

export function verifyCsrfOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (origin) {
    try {
      return origin === new URL(request.url).origin;
    } catch {
      return false;
    }
  }
  const sfs = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
  if (sfs) {
    return sfs === "same-origin" || sfs === "none";
  }
  return true;
}

export function parseBearerToken(request: Request): string {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return "";
  return auth.slice(7).trim();
}

const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;
export function isValidEmail(email: string): boolean {
  const s = String(email || "").trim();
  return Boolean(s && s.length <= 128 && EMAIL_RE.test(s));
}

const DEVICE_ID_RE = /^[a-z0-9][a-z0-9_-]{3,39}$/;
export function sanitizeDeviceId(raw: unknown): string {
  const s = String(raw ?? "").trim().toLowerCase().replace(/[:]/g, "");
  return DEVICE_ID_RE.test(s) ? s : "";
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(String(val ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function getAppOrigin(request: Request, env: Env): string {
  const configured = String(env.APP_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  return new URL(request.url).origin;
}

export function getCookieSecret(env: Env): string {
  return String(env.COOKIE_SECRET || "plantpals-dev-insecure-fallback-secret").trim();
}
