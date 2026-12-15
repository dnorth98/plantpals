import { generateId, generateUrlSafeToken, sha256Hex } from "../lib/crypto.js";
import type { InviteRow, MemberRole, TenantRow, UserRow } from "../types.js";
import { createUser, getUserByEmail } from "./auth.js";

export async function createTenant(
  db: D1Database,
  opts: { name: string; ownerUserId: string; timezone?: string }
): Promise<TenantRow> {
  const now = Math.floor(Date.now() / 1000);
  const id = generateId("ten");
  const name = opts.name.trim().slice(0, 60) || "My Household";
  const timezone = (opts.timezone || "America/Toronto").trim().slice(0, 48);
  await db.batch([
    db
      .prepare("INSERT INTO tenants (id, name, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(id, name, timezone, now, now),
    db
      .prepare("INSERT INTO tenant_memberships (tenant_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)")
      .bind(id, opts.ownerUserId, now),
  ]);
  return { id, name, timezone, created_at: now, updated_at: now };
}

export async function getTenant(db: D1Database, tenantId: string): Promise<TenantRow | null> {
  return (
    (await db
      .prepare("SELECT id, name, timezone, created_at, updated_at FROM tenants WHERE id = ?")
      .bind(tenantId)
      .first<TenantRow>()) || null
  );
}

export async function updateTenant(
  db: D1Database,
  tenantId: string,
  opts: { name?: string; timezone?: string }
): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (opts.name !== undefined) {
    const clean = opts.name.trim().slice(0, 60);
    if (!clean) throw new Error("Household name cannot be empty");
    sets.push("name = ?");
    params.push(clean);
  }
  if (opts.timezone !== undefined) {
    sets.push("timezone = ?");
    params.push(opts.timezone.trim().slice(0, 48) || "America/Toronto");
  }
  if (!sets.length) return false;
  sets.push("updated_at = ?");
  params.push(Math.floor(Date.now() / 1000), tenantId);
  const res = await db.prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?`).bind(...params).run();
  return Number(res.meta?.changes || 0) > 0;
}

export interface TenantMemberInfo {
  user_id: string;
  email: string;
  display_name: string;
  role: MemberRole;
  joined_at: number;
}

export async function listTenantMembers(db: D1Database, tenantId: string): Promise<TenantMemberInfo[]> {
  const { results } = await db
    .prepare(
      "SELECT u.id AS user_id, u.email, u.display_name, m.role, m.joined_at " +
        "FROM tenant_memberships m JOIN users u ON u.id = m.user_id " +
        "WHERE m.tenant_id = ? ORDER BY m.joined_at ASC"
    )
    .bind(tenantId)
    .all<TenantMemberInfo>();
  return results || [];
}

export async function updateMemberRole(
  db: D1Database,
  tenantId: string,
  targetUserId: string,
  newRole: MemberRole
): Promise<void> {
  const members = await listTenantMembers(db, tenantId);
  const target = members.find((m) => m.user_id === targetUserId);
  if (!target) throw new Error("Member not found in this household");
  if (target.role === "owner" && newRole !== "owner") {
    const owners = members.filter((m) => m.role === "owner");
    if (owners.length <= 1) throw new Error("Cannot demote the last household owner");
  }
  await db
    .prepare("UPDATE tenant_memberships SET role = ? WHERE tenant_id = ? AND user_id = ?")
    .bind(newRole, tenantId, targetUserId)
    .run();
}

export async function removeMember(
  db: D1Database,
  tenantId: string,
  targetUserId: string
): Promise<void> {
  const members = await listTenantMembers(db, tenantId);
  const target = members.find((m) => m.user_id === targetUserId);
  if (!target) throw new Error("Member not found in this household");
  if (target.role === "owner") {
    const owners = members.filter((m) => m.role === "owner");
    if (owners.length <= 1) throw new Error("Cannot remove the last household owner");
  }
  await db
    .prepare("DELETE FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?")
    .bind(tenantId, targetUserId)
    .run();
}

export async function createInvite(
  db: D1Database,
  opts: {
    tenantId: string;
    email: string;
    displayName?: string;
    role: "admin" | "member";
    invitedBy: string;
    ttlSec?: number;
  }
): Promise<{ rawToken: string; invite: InviteRow }> {
  const normEmail = opts.email.trim().toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  const ttl = opts.ttlSec ?? 7 * 86400;
  const rawToken = generateUrlSafeToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const id = generateId("inv");
  const displayName = (opts.displayName || "").trim().slice(0, 48);

  await db.batch([
    db.prepare("DELETE FROM invites WHERE tenant_id = ? AND email = ?").bind(opts.tenantId, normEmail),
    db
      .prepare(
        "INSERT INTO invites (id, tenant_id, email, display_name, role, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(id, opts.tenantId, normEmail, displayName, opts.role, tokenHash, opts.invitedBy, now, now + ttl),
  ]);

  return {
    rawToken,
    invite: {
      id,
      tenant_id: opts.tenantId,
      email: normEmail,
      display_name: displayName,
      role: opts.role,
      token_hash: tokenHash,
      invited_by: opts.invitedBy,
      created_at: now,
      expires_at: now + ttl,
    },
  };
}

export async function peekInviteByToken(
  db: D1Database,
  rawToken: string
): Promise<(InviteRow & { household_name: string; inviter_name: string }) | null> {
  const tokenHash = await sha256Hex(String(rawToken || "").trim());
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      "SELECT i.id, i.tenant_id, i.email, i.display_name, i.role, i.token_hash, i.invited_by, i.created_at, i.expires_at, " +
        "t.name AS household_name, u.display_name AS inviter_name " +
        "FROM invites i JOIN tenants t ON t.id = i.tenant_id JOIN users u ON u.id = i.invited_by " +
        "WHERE i.token_hash = ?"
    )
    .bind(tokenHash)
    .first<InviteRow & { household_name: string; inviter_name: string }>();
  if (!row || Number(row.expires_at) <= now) return null;
  return row;
}

export async function acceptInvite(
  db: D1Database,
  opts: {
    rawToken: string;
    passwordHash?: string;
    displayName?: string;
    existingUserId?: string;
  }
): Promise<{ user: UserRow; tenantId: string; role: "admin" | "member" }> {
  const invite = await peekInviteByToken(db, opts.rawToken);
  if (!invite) throw new Error("Invite link is invalid or has expired");

  let user: UserRow | null = null;
  if (opts.existingUserId) {
    user = await getUserByEmail(db, invite.email);
    if (!user || user.id !== opts.existingUserId) {
      throw new Error("Signed-in account email does not match invite email");
    }
  } else {
    const existing = await getUserByEmail(db, invite.email);
    if (existing) {
      throw new Error("An account with this email already exists. Please sign in to accept the invite.");
    }
    if (!opts.passwordHash) {
      throw new Error("Password is required to create your account");
    }
    user = await createUser(db, {
      email: invite.email,
      displayName: opts.displayName?.trim() || invite.display_name || invite.email.split("@")[0],
      passwordHash: opts.passwordHash,
    });
  }

  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db
      .prepare(
        "INSERT INTO tenant_memberships (tenant_id, user_id, role, joined_at) VALUES (?, ?, ?, ?) " +
          "ON CONFLICT(tenant_id, user_id) DO UPDATE SET role = excluded.role"
      )
      .bind(invite.tenant_id, user.id, invite.role, now),
    db.prepare("DELETE FROM invites WHERE id = ?").bind(invite.id),
  ]);

  return { user, tenantId: invite.tenant_id, role: invite.role };
}

export async function listTenantInvites(db: D1Database, tenantId: string): Promise<InviteRow[]> {
  const now = Math.floor(Date.now() / 1000);
  const { results } = await db
    .prepare(
      "SELECT id, tenant_id, email, display_name, role, token_hash, invited_by, created_at, expires_at " +
        "FROM invites WHERE tenant_id = ? AND expires_at > ? ORDER BY created_at DESC"
    )
    .bind(tenantId, now)
    .all<InviteRow>();
  return results || [];
}

export async function revokeInvite(db: D1Database, tenantId: string, inviteId: string): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM invites WHERE id = ? AND tenant_id = ?")
    .bind(inviteId, tenantId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}
