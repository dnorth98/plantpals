import { generateId, generateUrlSafeToken, sha256Hex } from "../lib/crypto.js";
import type { MembershipRow, UserRow } from "../types.js";

const RATE_WINDOW_SEC = 60 * 15;
const RATE_MAX_FAILS = 10;

export async function getUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  const norm = String(email || "").trim().toLowerCase();
  if (!norm) return null;
  return (
    (await db
      .prepare(
        "SELECT id, email, display_name, password_hash, token_version, email_alerts_enabled, email_verified, created_at, updated_at, last_login_at FROM users WHERE email = ?"
      )
      .bind(norm)
      .first<UserRow>()) || null
  );
}

export async function getUserById(db: D1Database, userId: string): Promise<UserRow | null> {
  return (
    (await db
      .prepare(
        "SELECT id, email, display_name, password_hash, token_version, email_alerts_enabled, email_verified, created_at, updated_at, last_login_at FROM users WHERE id = ?"
      )
      .bind(userId)
      .first<UserRow>()) || null
  );
}

export async function createUser(
  db: D1Database,
  opts: { email: string; displayName: string; passwordHash: string; emailVerified?: boolean }
): Promise<UserRow> {
  const now = Math.floor(Date.now() / 1000);
  const id = generateId("usr");
  const email = opts.email.trim().toLowerCase();
  const displayName = opts.displayName.trim().slice(0, 48) || email.split("@")[0];
  const emailVerified = opts.emailVerified === false ? 0 : 1;
  await db
    .prepare(
      "INSERT INTO users (id, email, display_name, password_hash, token_version, email_alerts_enabled, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?)"
    )
    .bind(id, email, displayName, opts.passwordHash, emailVerified, now, now)
    .run();
  return {
    id,
    email,
    display_name: displayName,
    password_hash: opts.passwordHash,
    token_version: 0,
    email_alerts_enabled: 1,
    email_verified: emailVerified,
    created_at: now,
    updated_at: now,
    last_login_at: null,
  };
}

export async function updateUserLastLogin(db: D1Database, userId: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, userId).run();
}

export async function updateUserPassword(
  db: D1Database,
  userId: string,
  newPasswordHash: string
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?")
    .bind(newPasswordHash, now, userId)
    .run();
}

export async function updateUserPreferences(
  db: D1Database,
  userId: string,
  opts: { displayName?: string; emailAlertsEnabled?: boolean }
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (opts.displayName !== undefined) {
    sets.push("display_name = ?");
    params.push(opts.displayName.trim().slice(0, 48));
  }
  if (opts.emailAlertsEnabled !== undefined) {
    sets.push("email_alerts_enabled = ?");
    params.push(opts.emailAlertsEnabled ? 1 : 0);
  }
  if (!sets.length) return;
  sets.push("updated_at = ?");
  params.push(Math.floor(Date.now() / 1000), userId);
  await db.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...params).run();
}

export async function getMembership(
  db: D1Database,
  tenantId: string,
  userId: string
): Promise<MembershipRow | null> {
  return (
    (await db
      .prepare(
        "SELECT m.tenant_id, m.user_id, m.role, m.joined_at, t.name AS tenant_name FROM tenant_memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.tenant_id = ? AND m.user_id = ?"
      )
      .bind(tenantId, userId)
      .first<MembershipRow>()) || null
  );
}

export async function listUserMemberships(db: D1Database, userId: string): Promise<MembershipRow[]> {
  const { results } = await db
    .prepare(
      "SELECT m.tenant_id, m.user_id, m.role, m.joined_at, t.name AS tenant_name FROM tenant_memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? ORDER BY m.joined_at ASC"
    )
    .bind(userId)
    .all<MembershipRow>();
  return results || [];
}

export async function checkLoginRateLimit(db: D1Database, ip: string, email: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const keys = [`ip:${ip || "unknown"}`];
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (cleanEmail) keys.push(`email:${cleanEmail}`);
  for (const key of keys) {
    const row = await db
      .prepare("SELECT fails, window_start FROM login_attempts WHERE key = ?")
      .bind(key)
      .first<{ fails: number; window_start: number }>();
    if (row && now - Number(row.window_start) <= RATE_WINDOW_SEC && Number(row.fails) >= RATE_MAX_FAILS) {
      return true;
    }
  }
  return false;
}

export async function recordLoginFailure(db: D1Database, ip: string, email: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const keys = [`ip:${ip || "unknown"}`];
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (cleanEmail) keys.push(`email:${cleanEmail}`);
  for (const key of keys) {
    const row = await db
      .prepare("SELECT fails, window_start FROM login_attempts WHERE key = ?")
      .bind(key)
      .first<{ fails: number; window_start: number }>();
    if (!row || now - Number(row.window_start) > RATE_WINDOW_SEC) {
      await db
        .prepare(
          "INSERT INTO login_attempts(key, fails, window_start) VALUES(?, 1, ?) ON CONFLICT(key) DO UPDATE SET fails = 1, window_start = excluded.window_start"
        )
        .bind(key, now)
        .run();
    } else {
      await db.prepare("UPDATE login_attempts SET fails = fails + 1 WHERE key = ?").bind(key).run();
    }
  }
}

export async function clearLoginFailures(db: D1Database, ip: string, email: string): Promise<void> {
  await db.prepare("DELETE FROM login_attempts WHERE key = ?").bind(`ip:${ip || "unknown"}`).run();
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (cleanEmail) {
    await db.prepare("DELETE FROM login_attempts WHERE key = ?").bind(`email:${cleanEmail}`).run();
  }
}

export async function createEmailVerification(
  db: D1Database,
  user: UserRow,
  ttlSec = 86400
): Promise<string> {
  const rawToken = generateUrlSafeToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("DELETE FROM email_verifications WHERE user_id = ?").bind(user.id).run();
  await db
    .prepare(
      "INSERT INTO email_verifications (token_hash, user_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(tokenHash, user.id, user.email, now, now + ttlSec)
    .run();
  return rawToken;
}

export async function consumeEmailVerification(
  db: D1Database,
  rawToken: string
): Promise<UserRow | null> {
  const tokenHash = await sha256Hex(String(rawToken || "").trim());
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare("SELECT user_id, expires_at FROM email_verifications WHERE token_hash = ?")
    .bind(tokenHash)
    .first<{ user_id: string; expires_at: number }>();
  if (!row || Number(row.expires_at) <= now) return null;
  await db.batch([
    db.prepare("UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?").bind(now, row.user_id),
    db.prepare("DELETE FROM email_verifications WHERE user_id = ?").bind(row.user_id),
  ]);
  return getUserById(db, row.user_id);
}

export async function createPasswordReset(
  db: D1Database,
  user: UserRow,
  ttlSec = 900
): Promise<string> {
  const rawToken = generateUrlSafeToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("DELETE FROM password_resets WHERE user_id = ?").bind(user.id).run();
  await db
    .prepare(
      "INSERT INTO password_resets (token_hash, user_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(tokenHash, user.id, user.email, now, now + ttlSec)
    .run();
  return rawToken;
}

export async function peekPasswordReset(
  db: D1Database,
  rawToken: string
): Promise<{ user_id: string; email: string; expires_at: number } | null> {
  const tokenHash = await sha256Hex(String(rawToken || "").trim());
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare("SELECT user_id, email, expires_at FROM password_resets WHERE token_hash = ?")
    .bind(tokenHash)
    .first<{ user_id: string; email: string; expires_at: number }>();
  if (!row || Number(row.expires_at) <= now) return null;
  return row;
}

export async function consumePasswordReset(
  db: D1Database,
  rawToken: string,
  newPasswordHash: string
): Promise<boolean> {
  const tokenHash = await sha256Hex(String(rawToken || "").trim());
  const row = await peekPasswordReset(db, rawToken);
  if (!row) return false;
  await updateUserPassword(db, row.user_id, newPasswordHash);
  await db.prepare("DELETE FROM password_resets WHERE token_hash = ?").bind(tokenHash).run();
  return true;
}
