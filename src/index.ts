import { evaluateAllTenantAlerts } from "./db/telemetry.js";
import { errorResponse, jsonResponse, verifyCsrfOrigin } from "./lib/http.js";
import { handleAdminRoutes } from "./routes/admin.js";
import { handleAiRoutes } from "./routes/ai.js";
import { handleAlertRoutes } from "./routes/alerts.js";
import { handleAuthRoutes, resolveSession } from "./routes/auth.js";
import { handleDeviceRoutes } from "./routes/devices.js";
import { handleHouseholdRoutes, handlePublicInviteRoutes } from "./routes/households.js";
import { handleDeviceApiRoutes } from "./routes/ingest.js";
import type { Env } from "./types.js";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === "/health") {
      if (method !== "GET") {
        return errorResponse("Method Not Allowed", 405, { Allow: "GET" });
      }
      return jsonResponse({ ok: true, service: "plantpals" });
    }

    if (path.startsWith("/api/")) {
      if (!env.DB) {
        return errorResponse("Cloudflare D1 binding (DB) is not configured", 503);
      }

      // 1. Device-to-Cloud API (Bearer device_id:device_secret auth, no browser CSRF)
      const deviceRes = await handleDeviceApiRoutes(request, env, path, method);
      if (deviceRes) return deviceRes;

      // 2. Browser CSRF origin check for state-changing requests
      if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
        if (!verifyCsrfOrigin(request)) {
          return errorResponse("Invalid request origin", 403);
        }
      }

      // 3. Public Auth & Invite Peek/Accept endpoints
      const authRes = await handleAuthRoutes(request, env, path, method);
      if (authRes) return authRes;

      const pubInviteRes = await handlePublicInviteRoutes(request, env, path, method);
      if (pubInviteRes) return pubInviteRes;

      // 4. Authenticated Tenant-Scoped API Routes
      const session = await resolveSession(request, env);
      if (!session) {
        return errorResponse("Authentication required", 401);
      }

      const adminRes = await handleAdminRoutes(request, env, session, path, method);
      if (adminRes) return adminRes;

      const houseRes = await handleHouseholdRoutes(request, env, session, path, method);
      if (houseRes) return houseRes;

      const devRes = await handleDeviceRoutes(request, env, session, path, method);
      if (devRes) return devRes;

      const alertRes = await handleAlertRoutes(request, env, session, path, method);
      if (alertRes) return alertRes;

      const aiRes = await handleAiRoutes(request, env, path, method);
      if (aiRes) return aiRes;

      return errorResponse("API endpoint not found", 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("PlantPals Worker Running", { status: 200 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.DB) return;
    const nowSec = Math.floor(Date.now() / 1000);
    ctx.waitUntil(evaluateAllTenantAlerts(env.DB, env, nowSec));
  },
};
