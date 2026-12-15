import { errorResponse, jsonResponse, sanitizeDeviceId } from "../lib/http.js";
import type { Env, SessionContext } from "../types.js";
import { isSiteAdmin } from "./auth.js";

export async function handleAdminRoutes(
  _request: Request,
  env: Env,
  session: SessionContext,
  path: string,
  method: string
): Promise<Response | null> {
  if (!path.startsWith("/api/admin/")) return null;

  if (!isSiteAdmin(session.email, env)) {
    return errorResponse("Site admin access required", 403);
  }

  if (path === "/api/admin/overview" && method === "GET") {
    const [tenantsRes, membersRes, usersCountRes, devicesRes, alertsRes] = await Promise.all([
      env.DB.prepare("SELECT id, name, timezone, created_at FROM tenants ORDER BY created_at ASC").all<{
        id: string;
        name: string;
        timezone: string;
        created_at: number;
      }>(),
      env.DB.prepare(
        "SELECT m.tenant_id, m.user_id, m.role, u.email, u.display_name " +
          "FROM tenant_memberships m JOIN users u ON u.id = m.user_id ORDER BY m.joined_at ASC"
      ).all<{
        tenant_id: string;
        user_id: string;
        role: string;
        email: string;
        display_name: string;
      }>(),
      env.DB.prepare("SELECT COUNT(*) AS cnt FROM users").first<{ cnt: number }>(),
      env.DB.prepare(
        "SELECT device_id, tenant_id, parent_device_id, probe_channel, hardware_type, max_probes, " +
          "plant_name, room, species, last_moisture_pct, last_lux, last_battery_pct, last_battery_mv, " +
          "last_seen, fw_version, token_hash, is_demo, sleep_interval_sec, moisture_alert_pct, battery_alert_pct " +
          "FROM devices ORDER BY created_at ASC"
      ).all<{
        device_id: string;
        tenant_id: string | null;
        parent_device_id: string | null;
        probe_channel: number;
        hardware_type: string;
        max_probes: number;
        plant_name: string;
        room: string;
        species: string;
        last_moisture_pct: number | null;
        last_lux: number | null;
        last_battery_pct: number | null;
        last_battery_mv: number | null;
        last_seen: number | null;
        fw_version: string | null;
        token_hash: string | null;
        is_demo: number;
        sleep_interval_sec: number;
        moisture_alert_pct: number;
        battery_alert_pct: number;
      }>(),
      env.DB.prepare(
        "SELECT tenant_id, device_id FROM alerts WHERE status = 'active'"
      ).all<{ tenant_id: string; device_id: string }>(),
    ]);

    const tenants = tenantsRes.results || [];
    const members = membersRes.results || [];
    const devices = devicesRes.results || [];
    const activeAlerts = alertsRes.results || [];

    const tenantNameById = new Map(tenants.map((t) => [t.id, t.name]));
    const membersByTenant = new Map<string, typeof members>();
    for (const m of members) {
      const list = membersByTenant.get(m.tenant_id) || [];
      list.push(m);
      membersByTenant.set(m.tenant_id, list);
    }

    const alertsByTenant = new Map<string, number>();
    const alertsByDevice = new Map<string, number>();
    for (const a of activeAlerts) {
      alertsByTenant.set(a.tenant_id, (alertsByTenant.get(a.tenant_id) || 0) + 1);
      alertsByDevice.set(a.device_id, (alertsByDevice.get(a.device_id) || 0) + 1);
    }

    const devicesByTenant = new Map<string, number>();
    for (const d of devices) {
      if (d.tenant_id) {
        devicesByTenant.set(d.tenant_id, (devicesByTenant.get(d.tenant_id) || 0) + 1);
      }
    }

    const plantpalsCount = devices.filter((d) => !d.parent_device_id).length;
    const sproutsCount = devices.filter((d) => Boolean(d.parent_device_id)).length;

    return jsonResponse({
      totals: {
        households: tenants.length,
        users: Number(usersCountRes?.cnt || 0),
        plantpals: plantpalsCount,
        sprouts: sproutsCount,
        active_alerts: activeAlerts.length,
      },
      households: tenants.map((t) => ({
        id: t.id,
        name: t.name,
        timezone: t.timezone,
        created_at: t.created_at,
        device_count: devicesByTenant.get(t.id) || 0,
        active_alerts: alertsByTenant.get(t.id) || 0,
        members: membersByTenant.get(t.id) || [],
      })),
      devices: devices.map((d) => ({
        device_id: d.device_id,
        tenant_id: d.tenant_id,
        household_name: d.tenant_id ? tenantNameById.get(d.tenant_id) || d.tenant_id : "Unclaimed",
        parent_device_id: d.parent_device_id,
        probe_channel: d.probe_channel,
        is_satellite: Boolean(d.parent_device_id),
        hardware_type: d.hardware_type,
        max_probes: d.max_probes,
        plant_name: d.plant_name,
        room: d.room,
        species: d.species,
        last_moisture_pct: d.last_moisture_pct,
        last_lux: d.last_lux,
        last_battery_pct: d.last_battery_pct,
        last_battery_mv: d.last_battery_mv,
        last_seen: d.last_seen,
        fw_version: d.fw_version,
        paired: Boolean(d.token_hash || d.parent_device_id),
        is_demo: Boolean(d.is_demo),
        active_alerts: alertsByDevice.get(d.device_id) || 0,
      })),
    });
  }

  if (path.startsWith("/api/admin/households/") && method === "DELETE") {
    const tenantId = decodeURIComponent(path.slice("/api/admin/households/".length)).trim();
    if (!tenantId) return errorResponse("Invalid household ID", 400);
    if (tenantId === session.tenant_id) {
      return errorResponse("Cannot delete your currently active household", 400);
    }
    await env.DB.prepare("UPDATE devices SET token_hash = NULL WHERE tenant_id = ?").bind(tenantId).run();
    const res = await env.DB.prepare("DELETE FROM tenants WHERE id = ?").bind(tenantId).run();
    if (Number(res.meta?.changes || 0) === 0) {
      return errorResponse("Household not found", 404);
    }
    return jsonResponse({ ok: true });
  }

  if (path.startsWith("/api/admin/devices/") && method === "DELETE") {
    const deviceId = sanitizeDeviceId(decodeURIComponent(path.slice("/api/admin/devices/".length)));
    if (!deviceId) return errorResponse("Invalid device_id", 400);
    const res = await env.DB.prepare("DELETE FROM devices WHERE device_id = ?").bind(deviceId).run();
    if (Number(res.meta?.changes || 0) === 0) {
      return errorResponse("Device not found", 404);
    }
    return jsonResponse({ ok: true });
  }

  return null;
}
