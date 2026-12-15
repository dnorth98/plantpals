import {
  acknowledgeAlert,
  deletePushSubscription,
  evaluateAllTenantAlerts,
  listTenantAlerts,
  savePushSubscription,
  seedDemoHouseholdData,
} from "../db/telemetry.js";
import { errorResponse, jsonResponse } from "../lib/http.js";
import type { Env, SessionContext } from "../types.js";

export async function handleAlertRoutes(
  request: Request,
  env: Env,
  session: SessionContext,
  path: string,
  method: string
): Promise<Response | null> {
  const nowSec = Math.floor(Date.now() / 1000);

  if (path === "/api/alerts" && method === "GET") {
    const statusParam = new URL(request.url).searchParams.get("status") === "all" ? "all" : "active";
    const alerts = await listTenantAlerts(env.DB, session.tenant_id, statusParam);
    return jsonResponse({ alerts });
  }

  if (path.startsWith("/api/alerts/") && path.endsWith("/acknowledge") && method === "POST") {
    const alertId = decodeURIComponent(
      path.slice("/api/alerts/".length, -"/acknowledge".length)
    ).trim();
    if (!alertId) return errorResponse("Invalid alert ID", 400);
    const ok = await acknowledgeAlert(env.DB, session.tenant_id, alertId);
    if (!ok) return errorResponse("Active alert not found", 404);
    return jsonResponse({ ok: true });
  }

  if (path === "/api/alerts/evaluate" && method === "POST") {
    const res = await evaluateAllTenantAlerts(env.DB, env, nowSec, session.tenant_id);
    return jsonResponse({ ok: true, ...res });
  }

  if (path === "/api/push/vapid-key" && method === "GET") {
    return jsonResponse({
      configured: Boolean(env.VAPID_PUBLIC_KEY),
      public_key: env.VAPID_PUBLIC_KEY || null,
    });
  }

  if (path === "/api/push/subscribe" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const endpoint = String(body.endpoint || "").trim();
    const keys = (body.keys || {}) as Record<string, unknown>;
    const p256dh = String(keys.p256dh || "").trim();
    const authKey = String(keys.auth || "").trim();
    if (!endpoint || !p256dh || !authKey) {
      return errorResponse("Valid push subscription (endpoint, keys.p256dh, keys.auth) is required", 400);
    }
    await savePushSubscription(env.DB, {
      tenantId: session.tenant_id,
      userId: session.user_id,
      endpoint,
      p256dh,
      authKey,
    });
    return jsonResponse({ ok: true });
  }

  if (path === "/api/push/subscribe" && method === "DELETE") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const endpoint = String(body.endpoint || "").trim();
    if (!endpoint) return errorResponse("endpoint is required", 400);
    await deletePushSubscription(env.DB, session.tenant_id, endpoint);
    return jsonResponse({ ok: true });
  }

  if (path === "/api/demo/seed" && method === "POST") {
    const res = await seedDemoHouseholdData(env.DB, session.tenant_id, nowSec);
    return jsonResponse({ ok: true, ...res });
  }

  return null;
}
