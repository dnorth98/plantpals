import {
  checkLoginRateLimit,
  clearLoginFailures,
  consumeEmailVerification,
  consumePasswordReset,
  createEmailVerification,
  createPasswordReset,
  createUser,
  getMembership,
  getUserByEmail,
  getUserById,
  listUserMemberships,
  peekPasswordReset,
  recordLoginFailure,
  updateUserLastLogin,
  updateUserPreferences,
} from "../db/auth.js";
import { createTenant, getTenant } from "../db/households.js";
import {
  getSaltTag,
  hashPassword,
  signSessionCookie,
  verifyPassword,
  verifySessionCookie,
} from "../lib/crypto.js";
import { isEmailConfigured, sendPasswordResetEmail, sendVerificationEmail } from "../lib/email.js";
import {
  buildSessionCookie,
  COOKIE_NAME,
  errorResponse,
  getAppOrigin,
  getCookieSecret,
  isValidEmail,
  jsonResponse,
  parseCookie,
} from "../lib/http.js";
import type { Env, SessionContext } from "../types.js";

export function isSiteAdmin(email: string, env: Env): boolean {
  const raw = String(env.SITE_ADMIN_EMAILS || "").trim();
  if (!raw) return false;
  const target = String(email || "").trim().toLowerCase();
  if (!target) return false;
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(target);
}

export async function resolveSession(request: Request, env: Env): Promise<SessionContext | null> {
  if (!env.DB) return null;
  const token = parseCookie(request, COOKIE_NAME);
  if (!token) return null;
  const parsed = await verifySessionCookie(getCookieSecret(env), token);
  if (!parsed) return null;

  const user = await getUserById(env.DB, parsed.uid);
  if (!user) return null;
  if (Number(user.token_version) !== Number(parsed.tv)) return null;
  if (getSaltTag(user.password_hash) !== parsed.st) return null;

  const membership = await getMembership(env.DB, parsed.tid, user.id);
  if (!membership) return null;

  return {
    user_id: user.id,
    email: user.email,
    display_name: user.display_name,
    tenant_id: membership.tenant_id,
    tenant_name: membership.tenant_name || "Household",
    role: membership.role,
    token_version: user.token_version,
    email_alerts_enabled: Boolean(user.email_alerts_enabled),
  };
}

export async function issueSessionCookie(
  request: Request,
  env: Env,
  user: { id: string; token_version: number; password_hash: string },
  tenantId: string
): Promise<string> {
  const secret = getCookieSecret(env);
  const val = await signSessionCookie(secret, {
    uid: user.id,
    tid: tenantId,
    tv: user.token_version,
    st: getSaltTag(user.password_hash),
  });
  const isHttps = new URL(request.url).protocol === "https:";
  return buildSessionCookie(val, isHttps, false);
}

export async function handleAuthRoutes(
  request: Request,
  env: Env,
  path: string,
  method: string
): Promise<Response | null> {
  if (path === "/api/auth/status" && method === "GET") {
    const session = await resolveSession(request, env);
    if (!session) {
      return jsonResponse({
        authenticated: false,
        user: null,
        household: null,
        households: [],
        email_configured: isEmailConfigured(env),
      });
    }
    const [tenant, memberships] = await Promise.all([
      getTenant(env.DB, session.tenant_id),
      listUserMemberships(env.DB, session.user_id),
    ]);
    return jsonResponse({
      authenticated: true,
      user: {
        id: session.user_id,
        email: session.email,
        display_name: session.display_name,
        role: session.role,
        email_alerts_enabled: session.email_alerts_enabled,
        is_site_admin: isSiteAdmin(session.email, env),
      },
      household: tenant,
      households: memberships.map((m) => ({
        tenant_id: m.tenant_id,
        name: m.tenant_name || "Household",
        role: m.role,
      })),
      email_configured: isEmailConfigured(env),
    });
  }

  if (path === "/api/auth/signup" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const displayName = String(body.display_name || "").trim();
    const householdName = String(body.household_name || "").trim() || `${displayName || email.split("@")[0]}'s Home`;

    if (!isValidEmail(email)) return errorResponse("Please enter a valid email address", 400);
    if (password.length < 8) return errorResponse("Password must be at least 8 characters", 400);

    const existing = await getUserByEmail(env.DB, email);
    if (existing) {
      if (!existing.email_verified) {
        return jsonResponse(
          {
            detail:
              "This email is already registered and awaiting verification. Check your inbox or resend the verification email.",
            error:
              "This email is already registered and awaiting verification. Check your inbox or resend the verification email.",
            code: "email_unverified",
          },
          409
        );
      }
      return errorResponse("An account with this email already exists", 409);
    }

    const requireVerify = isEmailConfigured(env) || env.REQUIRE_EMAIL_VERIFICATION === "true";
    const passwordHash = await hashPassword(password);
    const user = await createUser(env.DB, {
      email,
      displayName: displayName || email.split("@")[0],
      passwordHash,
      emailVerified: !requireVerify,
    });
    const tenant = await createTenant(env.DB, {
      name: householdName,
      ownerUserId: user.id,
      timezone: String(body.timezone || "America/Toronto"),
    });

    if (requireVerify) {
      const rawToken = await createEmailVerification(env.DB, user, 86400);
      const verifyUrl = `${getAppOrigin(request, env)}/verify?token=${encodeURIComponent(rawToken)}`;
      const emailRes = await sendVerificationEmail(env, {
        toEmail: user.email,
        verifyUrl,
        displayName: user.display_name,
      });
      return jsonResponse(
        {
          ok: true,
          verification_required: true,
          email: user.email,
          email_sent: emailRes.sent,
          message: "Please check your email to verify your account before signing in.",
        },
        201
      );
    }

    const setCookie = await issueSessionCookie(request, env, user, tenant.id);
    return jsonResponse(
      {
        ok: true,
        verification_required: false,
        user: { id: user.id, email: user.email, display_name: user.display_name, role: "owner" },
        household: tenant,
      },
      201,
      { "Set-Cookie": setCookie }
    );
  }

  if (path === "/api/auth/login" && method === "POST") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) return errorResponse("Email and password are required", 400);

    if (await checkLoginRateLimit(env.DB, ip, email)) {
      return errorResponse("Too many failed login attempts. Try again in 15 minutes.", 429);
    }

    const user = await getUserByEmail(env.DB, email);
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      await recordLoginFailure(env.DB, ip, email);
      return errorResponse("Invalid email or password", 401);
    }

    await clearLoginFailures(env.DB, ip, email);

    if (!user.email_verified) {
      return jsonResponse(
        {
          detail: "Please verify your email address before signing in.",
          error: "Please verify your email address before signing in.",
          code: "email_unverified",
        },
        403
      );
    }

    await updateUserLastLogin(env.DB, user.id);

    const memberships = await listUserMemberships(env.DB, user.id);
    if (memberships.length === 0) {
      const tenant = await createTenant(env.DB, {
        name: `${user.display_name}'s Home`,
        ownerUserId: user.id,
      });
      const setCookie = await issueSessionCookie(request, env, user, tenant.id);
      return jsonResponse(
        { ok: true, user: { id: user.id, email: user.email, display_name: user.display_name }, household: tenant },
        200,
        { "Set-Cookie": setCookie }
      );
    }

    const active = memberships[0];
    const setCookie = await issueSessionCookie(request, env, user, active.tenant_id);
    return jsonResponse(
      {
        ok: true,
        user: { id: user.id, email: user.email, display_name: user.display_name, role: active.role },
        household: { id: active.tenant_id, name: active.tenant_name },
      },
      200,
      { "Set-Cookie": setCookie }
    );
  }

  if (path === "/api/auth/verify-email" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const token = String(body.token || "").trim();
    if (!token) return errorResponse("Verification token is required", 400);

    const user = await consumeEmailVerification(env.DB, token);
    if (!user) return errorResponse("Verification link is invalid or has expired", 400);

    await updateUserLastLogin(env.DB, user.id);
    const memberships = await listUserMemberships(env.DB, user.id);
    const activeTenantId =
      memberships[0]?.tenant_id ||
      (await createTenant(env.DB, { name: `${user.display_name}'s Home`, ownerUserId: user.id })).id;

    const setCookie = await issueSessionCookie(request, env, user, activeTenantId);
    return jsonResponse(
      {
        ok: true,
        verified: true,
        user: { id: user.id, email: user.email, display_name: user.display_name },
      },
      200,
      { "Set-Cookie": setCookie }
    );
  }

  if (path === "/api/auth/resend-verification" && method === "POST") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const email = String(body.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) return errorResponse("Please enter a valid email address", 400);

    if (await checkLoginRateLimit(env.DB, ip, email)) {
      return errorResponse("Too many requests. Please try again in 15 minutes.", 429);
    }

    const user = await getUserByEmail(env.DB, email);
    if (user && !user.email_verified && isEmailConfigured(env)) {
      const rawToken = await createEmailVerification(env.DB, user, 86400);
      const verifyUrl = `${getAppOrigin(request, env)}/verify?token=${encodeURIComponent(rawToken)}`;
      await sendVerificationEmail(env, {
        toEmail: user.email,
        verifyUrl,
        displayName: user.display_name,
      });
    }
    return jsonResponse({
      ok: true,
      message: "If an unverified account exists for that email, a new verification link has been sent.",
    });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const isHttps = new URL(request.url).protocol === "https:";
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": buildSessionCookie("", isHttps, true) });
  }

  if (path === "/api/auth/forgot-password" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const email = String(body.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) return errorResponse("Please enter a valid email address", 400);

    const user = await getUserByEmail(env.DB, email);
    if (user && isEmailConfigured(env)) {
      const rawToken = await createPasswordReset(env.DB, user, 900);
      const resetUrl = `${getAppOrigin(request, env)}/reset?token=${encodeURIComponent(rawToken)}`;
      await sendPasswordResetEmail(env, {
        toEmail: user.email,
        resetUrl,
        accountLabel: user.display_name || user.email,
      });
    }
    return jsonResponse({
      ok: true,
      email_configured: isEmailConfigured(env),
      message: "If an account exists for that email, a reset link has been sent.",
    });
  }

  if (path === "/api/auth/reset/peek" && method === "GET") {
    const url = new URL(request.url);
    const token = url.searchParams.get("token") || "";
    const row = await peekPasswordReset(env.DB, token);
    if (!row) return errorResponse("Reset link is invalid or has expired", 404);
    return jsonResponse({ ok: true, email: row.email });
  }

  if (path === "/api/auth/reset-password" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const token = String(body.token || "").trim();
    const newPassword = String(body.password || "");
    if (newPassword.length < 8) return errorResponse("Password must be at least 8 characters", 400);
    const ok = await consumePasswordReset(env.DB, token, await hashPassword(newPassword));
    if (!ok) return errorResponse("Reset link is invalid or has expired", 400);
    return jsonResponse({ ok: true });
  }

  if (path === "/api/auth/preferences" && method === "PATCH") {
    const session = await resolveSession(request, env);
    if (!session) return errorResponse("Authentication required", 401);
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    await updateUserPreferences(env.DB, session.user_id, {
      displayName: body.display_name !== undefined ? String(body.display_name) : undefined,
      emailAlertsEnabled:
        body.email_alerts_enabled !== undefined ? Boolean(body.email_alerts_enabled) : undefined,
    });
    return jsonResponse({ ok: true });
  }

  return null;
}
