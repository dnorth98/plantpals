import { getMembership, getUserByEmail, getUserById, listUserMemberships } from "../db/auth.js";
import {
  acceptInvite,
  createInvite,
  getTenant,
  listTenantInvites,
  listTenantMembers,
  peekInviteByToken,
  removeMember,
  revokeInvite,
  updateMemberRole,
  updateTenant,
} from "../db/households.js";
import { hashPassword, verifyPassword } from "../lib/crypto.js";
import { isEmailConfigured, sendInviteEmail } from "../lib/email.js";
import { errorResponse, getAppOrigin, isValidEmail, jsonResponse } from "../lib/http.js";
import type { Env, MemberRole, SessionContext } from "../types.js";
import { issueSessionCookie, resolveSession } from "./auth.js";

export async function handlePublicInviteRoutes(
  request: Request,
  env: Env,
  path: string,
  method: string
): Promise<Response | null> {
  if (path === "/api/invites/peek" && method === "GET") {
    const token = new URL(request.url).searchParams.get("token") || "";
    const invite = await peekInviteByToken(env.DB, token);
    if (!invite) return errorResponse("Invite link is invalid or has expired", 404);
    const existing = await getUserByEmail(env.DB, invite.email);
    return jsonResponse({
      ok: true,
      email: invite.email,
      display_name: invite.display_name,
      role: invite.role,
      household_name: invite.household_name,
      inviter_name: invite.inviter_name,
      account_exists: Boolean(existing),
      expires_at: invite.expires_at,
    });
  }

  if (path === "/api/invites/accept" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const rawToken = String(body.token || "").trim();
    if (!rawToken) return errorResponse("Invite token is required", 400);

    const invite = await peekInviteByToken(env.DB, rawToken);
    if (!invite) return errorResponse("Invite link is invalid or has expired", 404);

    const session = await resolveSession(request, env);
    const existing = await getUserByEmail(env.DB, invite.email);

    try {
      if (existing) {
        if (session && session.user_id === existing.id) {
          const res = await acceptInvite(env.DB, { rawToken, existingUserId: existing.id });
          const userRow = (await getUserById(env.DB, res.user.id))!;
          const setCookie = await issueSessionCookie(request, env, userRow, res.tenantId);
          return jsonResponse(
            { ok: true, tenant_id: res.tenantId, role: res.role },
            200,
            { "Set-Cookie": setCookie }
          );
        }
        const pw = String(body.password || "");
        if (!pw || !(await verifyPassword(pw, existing.password_hash))) {
          return errorResponse("Account already exists for this email. Enter your existing password to join.", 401);
        }
        const res = await acceptInvite(env.DB, { rawToken, existingUserId: existing.id });
        const userRow = (await getUserById(env.DB, res.user.id))!;
        const setCookie = await issueSessionCookie(request, env, userRow, res.tenantId);
        return jsonResponse(
          { ok: true, tenant_id: res.tenantId, role: res.role },
          200,
          { "Set-Cookie": setCookie }
        );
      }

      const password = String(body.password || "");
      if (password.length < 8) {
        return errorResponse("Password must be at least 8 characters", 400);
      }
      const res = await acceptInvite(env.DB, {
        rawToken,
        passwordHash: await hashPassword(password),
        displayName: body.display_name ? String(body.display_name) : undefined,
      });
      const setCookie = await issueSessionCookie(request, env, res.user, res.tenantId);
      return jsonResponse(
        { ok: true, tenant_id: res.tenantId, role: res.role },
        201,
        { "Set-Cookie": setCookie }
      );
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : "Failed to accept invite", 400);
    }
  }

  return null;
}

export async function handleHouseholdRoutes(
  request: Request,
  env: Env,
  session: SessionContext,
  path: string,
  method: string
): Promise<Response | null> {
  const isAdminOrOwner = session.role === "owner" || session.role === "admin";

  if (path === "/api/household" && method === "GET") {
    const [tenant, members, invites, memberships] = await Promise.all([
      getTenant(env.DB, session.tenant_id),
      listTenantMembers(env.DB, session.tenant_id),
      isAdminOrOwner ? listTenantInvites(env.DB, session.tenant_id) : Promise.resolve([]),
      listUserMemberships(env.DB, session.user_id),
    ]);
    return jsonResponse({
      household: tenant,
      role: session.role,
      members,
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        display_name: i.display_name,
        role: i.role,
        created_at: i.created_at,
        expires_at: i.expires_at,
      })),
      households: memberships.map((m) => ({
        tenant_id: m.tenant_id,
        name: m.tenant_name || "Household",
        role: m.role,
      })),
      email_configured: isEmailConfigured(env),
    });
  }

  if (path === "/api/household" && method === "PATCH") {
    if (!isAdminOrOwner) return errorResponse("Only household owners or admins can update settings", 403);
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    try {
      await updateTenant(env.DB, session.tenant_id, {
        name: body.name !== undefined ? String(body.name) : undefined,
        timezone: body.timezone !== undefined ? String(body.timezone) : undefined,
      });
      return jsonResponse({ ok: true, household: await getTenant(env.DB, session.tenant_id) });
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : "Update failed", 400);
    }
  }

  if (path === "/api/household/switch" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const targetTenantId = String(body.tenant_id || "").trim();
    if (!targetTenantId) return errorResponse("tenant_id is required", 400);

    const membership = await getMembership(env.DB, targetTenantId, session.user_id);
    if (!membership) return errorResponse("You are not a member of that household", 403);

    const user = await getUserById(env.DB, session.user_id);
    if (!user) return errorResponse("User not found", 404);

    const setCookie = await issueSessionCookie(request, env, user, targetTenantId);
    return jsonResponse(
      { ok: true, tenant_id: targetTenantId, role: membership.role },
      200,
      { "Set-Cookie": setCookie }
    );
  }

  if (path === "/api/household/invites" && method === "POST") {
    if (!isAdminOrOwner) return errorResponse("Only household owners or admins can send invites", 403);
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const email = String(body.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) return errorResponse("Please enter a valid email address", 400);
    const role: "admin" | "member" = body.role === "admin" ? "admin" : "member";
    const displayName = String(body.display_name || "").trim();

    const members = await listTenantMembers(env.DB, session.tenant_id);
    if (members.some((m) => m.email.toLowerCase() === email)) {
      return errorResponse("This person is already a member of your household", 409);
    }

    const { rawToken, invite } = await createInvite(env.DB, {
      tenantId: session.tenant_id,
      email,
      displayName,
      role,
      invitedBy: session.user_id,
    });
    const inviteUrl = `${getAppOrigin(request, env)}/invite?token=${encodeURIComponent(rawToken)}`;
    const emailRes = await sendInviteEmail(env, {
      toEmail: email,
      inviteUrl,
      inviterName: session.display_name,
      householdName: session.tenant_name,
      displayName,
    });

    return jsonResponse(
      {
        ok: true,
        invite: {
          id: invite.id,
          email: invite.email,
          display_name: invite.display_name,
          role: invite.role,
          expires_at: invite.expires_at,
        },
        invite_url: inviteUrl,
        email_sent: emailRes.sent,
        email_error: emailRes.error || undefined,
      },
      201
    );
  }

  if (path.startsWith("/api/household/invites/") && method === "DELETE") {
    if (!isAdminOrOwner) return errorResponse("Only household owners or admins can revoke invites", 403);
    const inviteId = decodeURIComponent(path.slice("/api/household/invites/".length)).trim();
    const ok = await revokeInvite(env.DB, session.tenant_id, inviteId);
    if (!ok) return errorResponse("Invite not found", 404);
    return jsonResponse({ ok: true });
  }

  if (path.startsWith("/api/household/members/") && method === "PATCH") {
    if (!isAdminOrOwner) return errorResponse("Only household owners or admins can manage members", 403);
    const targetUserId = decodeURIComponent(path.slice("/api/household/members/".length)).trim();
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const roleRaw = String(body.role || "");
    if (roleRaw !== "owner" && roleRaw !== "admin" && roleRaw !== "member") {
      return errorResponse("Role must be owner, admin, or member", 400);
    }
    try {
      await updateMemberRole(env.DB, session.tenant_id, targetUserId, roleRaw as MemberRole);
      return jsonResponse({ ok: true });
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : "Failed to update role", 400);
    }
  }

  if (path.startsWith("/api/household/members/") && method === "DELETE") {
    if (!isAdminOrOwner) return errorResponse("Only household owners or admins can remove members", 403);
    const targetUserId = decodeURIComponent(path.slice("/api/household/members/".length)).trim();
    try {
      await removeMember(env.DB, session.tenant_id, targetUserId);
      return jsonResponse({ ok: true });
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : "Failed to remove member", 400);
    }
  }

  return null;
}
