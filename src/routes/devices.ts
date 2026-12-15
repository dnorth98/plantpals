import {
  claimDevice,
  ConflictError,
  deleteTenantDevice,
  ensureSatelliteProbe,
  getTenantDevice,
  listChildProbes,
  listTenantDevices,
  openDeviceRepair,
  unclaimDevice,
  updateDevicePhoto,
  updateTenantDevice,
} from "../db/devices.js";
import {
  evaluateDeviceAlerts,
  listTenantAlerts,
  queryDeviceTelemetry,
  recordTelemetryReading,
} from "../db/telemetry.js";
import { computeDeviceHealth, evaluateLuxExposure, LIGHT_PROFILES } from "../lib/calibration.js";
import { clampInt, clampNum, errorResponse, jsonResponse, sanitizeDeviceId } from "../lib/http.js";
import type { DeviceRow, Env, LightProfile, SessionContext } from "../types.js";

function serializeDevice(
  dev: DeviceRow,
  nowSec: number,
  activeAlerts = 0,
  childrenSummary: Array<{ device_id: string; probe_channel: number; plant_name: string; room: string }> = []
) {
  const health = computeDeviceHealth(dev, nowSec);
  const hwType = dev.hardware_type || (dev.parent_device_id ? "child" : "standalone");
  const maxProbes = dev.max_probes ?? (hwType === "cluster" ? 4 : hwType === "child" ? 0 : 1);
  return {
    device_id: dev.device_id,
    tenant_id: dev.tenant_id,
    parent_device_id: dev.parent_device_id || null,
    probe_channel: dev.probe_channel ?? 1,
    is_satellite: Boolean(dev.parent_device_id),
    hardware_type: hwType,
    max_probes: maxProbes,
    child_capable: hwType === "cluster" && !dev.parent_device_id,
    child_count: childrenSummary.length,
    children: childrenSummary,
    paired: health.paired,
    claim_pending: Boolean(dev.claim_expires_at && dev.claim_expires_at > nowSec && !dev.token_hash),
    is_demo: Boolean(dev.is_demo),
    plant_name: dev.plant_name,
    room: dev.room,
    species: dev.species,
    notes: dev.notes,
    has_photo: Boolean(dev.photo_key || dev.photo_data_url),
    photo_url: dev.photo_key || dev.photo_data_url ? `/api/devices/${encodeURIComponent(dev.device_id)}/photo` : null,
    dry_raw: dev.dry_raw,
    wet_raw: dev.wet_raw,
    diffuser_factor: dev.diffuser_factor,
    moisture_alert_pct: dev.moisture_alert_pct,
    moisture_ideal_min_pct: dev.moisture_ideal_min_pct,
    moisture_ideal_max_pct: dev.moisture_ideal_max_pct,
    light_profile: dev.light_profile,
    lux_min: dev.lux_min,
    lux_max: dev.lux_max,
    battery_alert_pct: dev.battery_alert_pct,
    sleep_interval_sec: dev.sleep_interval_sec,
    fw_version: dev.fw_version,
    last_seen: dev.last_seen,
    last_moisture_raw: dev.last_moisture_raw,
    last_moisture_pct: dev.last_moisture_pct,
    last_lux: dev.last_lux,
    last_battery_mv: dev.last_battery_mv,
    last_battery_pct: dev.last_battery_pct,
    last_rssi: dev.last_rssi,
    last_wake_reason: dev.last_wake_reason,
    health,
    active_alerts: activeAlerts,
    created_at: dev.created_at,
    updated_at: dev.updated_at,
  };
}

function parseLightProfile(val: unknown): LightProfile | undefined {
  if (val === "low" || val === "indirect" || val === "bright_indirect" || val === "bright_direct") {
    return val;
  }
  return undefined;
}

export async function handleDeviceRoutes(
  request: Request,
  env: Env,
  session: SessionContext,
  path: string,
  method: string
): Promise<Response | null> {
  const nowSec = Math.floor(Date.now() / 1000);

  if (path === "/api/devices" && method === "GET") {
    const [devices, alerts] = await Promise.all([
      listTenantDevices(env.DB, session.tenant_id),
      listTenantAlerts(env.DB, session.tenant_id, "active"),
    ]);
    const alertCounts = new Map<string, number>();
    for (const a of alerts) {
      alertCounts.set(a.device_id, (alertCounts.get(a.device_id) || 0) + 1);
    }
    const childrenByParent = new Map<
      string,
      Array<{ device_id: string; probe_channel: number; plant_name: string; room: string }>
    >();
    for (const d of devices) {
      if (d.parent_device_id) {
        const list = childrenByParent.get(d.parent_device_id) || [];
        list.push({
          device_id: d.device_id,
          probe_channel: d.probe_channel ?? 2,
          plant_name: d.plant_name,
          room: d.room,
        });
        childrenByParent.set(d.parent_device_id, list);
      }
    }
    return jsonResponse({
      devices: devices.map((d) =>
        serializeDevice(d, nowSec, alertCounts.get(d.device_id) || 0, childrenByParent.get(d.device_id) || [])
      ),
    });
  }

  if (path === "/api/devices/claim" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const deviceId = sanitizeDeviceId(body.device_id);
    if (!deviceId) {
      return errorResponse("Valid device_id (4–40 lowercase alphanumeric, _ or -) is required", 400);
    }
    const lp = parseLightProfile(body.light_profile) || "indirect";
    const lpDefaults = LIGHT_PROFILES[lp];
    try {
      const dev = await claimDevice(env.DB, {
        tenantId: session.tenant_id,
        deviceId,
        claimCode: body.claim_code ? String(body.claim_code) : undefined,
        plantName: body.plant_name ? String(body.plant_name) : undefined,
        room: body.room ? String(body.room) : undefined,
        species: body.species ? String(body.species) : undefined,
        notes: body.notes ? String(body.notes) : undefined,
        dryRaw: body.dry_raw !== undefined ? clampInt(body.dry_raw, 100, 4095, 2600) : undefined,
        wetRaw: body.wet_raw !== undefined ? clampInt(body.wet_raw, 100, 4095, 1200) : undefined,
        diffuserFactor:
          body.diffuser_factor !== undefined ? clampNum(body.diffuser_factor, 0.5, 5.0, 1.2) : undefined,
        moistureAlertPct:
          body.moisture_alert_pct !== undefined ? clampInt(body.moisture_alert_pct, 5, 80, 30) : undefined,
        moistureIdealMinPct:
          body.moisture_ideal_min_pct !== undefined
            ? clampInt(body.moisture_ideal_min_pct, 5, 90, 35)
            : undefined,
        moistureIdealMaxPct:
          body.moisture_ideal_max_pct !== undefined
            ? clampInt(body.moisture_ideal_max_pct, 10, 100, 70)
            : undefined,
        lightProfile: lp,
        luxMin: body.lux_min !== undefined ? clampInt(body.lux_min, 0, 65000, lpDefaults.lux_min) : undefined,
        luxMax: body.lux_max !== undefined ? clampInt(body.lux_max, 100, 65535, lpDefaults.lux_max) : undefined,
        batteryAlertPct:
          body.battery_alert_pct !== undefined ? clampInt(body.battery_alert_pct, 5, 50, 20) : undefined,
        sleepIntervalSec:
          body.sleep_interval_sec !== undefined ? clampInt(body.sleep_interval_sec, 300, 86400, 7200) : undefined,
        hardwareType: body.hardware_type === "standalone" ? "standalone" : "cluster",
        maxProbes:
          body.max_probes !== undefined
            ? clampInt(body.max_probes, 1, 8, 4)
            : body.hardware_type === "standalone"
            ? 1
            : 4,
      });
      return jsonResponse({ ok: true, device: serializeDevice(dev, nowSec) }, 201);
    } catch (err) {
      if (err instanceof ConflictError) {
        return errorResponse(err.message, 409);
      }
      return errorResponse(err instanceof Error ? err.message : "Failed to claim device", 400);
    }
  }

  if (!path.startsWith("/api/devices/")) return null;
  const rest = path.slice("/api/devices/".length);
  const slashIdx = rest.indexOf("/");
  const deviceId = sanitizeDeviceId(decodeURIComponent(slashIdx >= 0 ? rest.slice(0, slashIdx) : rest));
  const subPath = slashIdx >= 0 ? rest.slice(slashIdx) : "";
  if (!deviceId) return errorResponse("Invalid device_id", 400);

  const dev = await getTenantDevice(env.DB, session.tenant_id, deviceId);
  if (!dev) return errorResponse("Device not found", 404);

  if (subPath === "" && method === "GET") {
    const [telemetry, alerts, children, parent] = await Promise.all([
      queryDeviceTelemetry(env.DB, session.tenant_id, deviceId, { hours: 48, limit: 120 }),
      listTenantAlerts(env.DB, session.tenant_id, "active"),
      dev.parent_device_id ? Promise.resolve([]) : listChildProbes(env.DB, session.tenant_id, deviceId),
      dev.parent_device_id ? getTenantDevice(env.DB, session.tenant_id, dev.parent_device_id) : Promise.resolve(null),
    ]);
    const devAlerts = alerts.filter((a) => a.device_id === deviceId);
    const luxEval = evaluateLuxExposure(
      telemetry.map((t) => t.lux_compensated),
      dev.lux_min,
      dev.lux_max
    );
    return jsonResponse({
      device: serializeDevice(dev, nowSec, devAlerts.length),
      lux_evaluation: luxEval,
      alerts: devAlerts,
      child_probes: children.map((c) => serializeDevice(c, nowSec)),
      parent_device: parent
        ? { device_id: parent.device_id, plant_name: parent.plant_name, room: parent.room }
        : null,
    });
  }

  if (subPath === "/probes" && method === "POST") {
    if (dev.parent_device_id) {
      return errorResponse("Cannot attach satellite probes to another satellite probe", 400);
    }
    if (dev.hardware_type !== "cluster") {
      return errorResponse("This sensor does not support Sprout probes.", 400);
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const channel = Number(body.channel);
    const maxProbes = Math.max(2, dev.max_probes || 4);
    if (!Number.isInteger(channel) || channel < 2 || channel > maxProbes) {
      return errorResponse(`channel must be an integer between 2 and ${maxProbes}`, 400);
    }
    const lp = parseLightProfile(body.light_profile);
    try {
      const { device: sat } = await ensureSatelliteProbe(env.DB, dev, channel, {
        plantName: body.plant_name ? String(body.plant_name) : undefined,
        room: body.room !== undefined ? String(body.room) : undefined,
        species: body.species !== undefined ? String(body.species) : undefined,
        notes: body.notes !== undefined ? String(body.notes) : undefined,
        lightProfile: lp,
        moistureAlertPct:
          body.moisture_alert_pct !== undefined ? clampInt(body.moisture_alert_pct, 5, 80, 30) : undefined,
        luxMin: body.lux_min !== undefined ? clampInt(body.lux_min, 0, 65000, 800) : undefined,
        luxMax: body.lux_max !== undefined ? clampInt(body.lux_max, 100, 65535, 5000) : undefined,
      });
      return jsonResponse({ ok: true, device: serializeDevice(sat, nowSec) }, 201);
    } catch (err) {
      if (err instanceof ConflictError) {
        return errorResponse(err.message, 409);
      }
      return errorResponse(err instanceof Error ? err.message : "Failed to add satellite probe", 400);
    }
  }

  if (subPath === "" && method === "PATCH") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const patch: Parameters<typeof updateTenantDevice>[3] = {};
    if (body.plant_name !== undefined) patch.plant_name = String(body.plant_name).trim().slice(0, 60) || "My Plant";
    if (body.room !== undefined) patch.room = String(body.room).trim().slice(0, 48);
    if (body.species !== undefined) patch.species = String(body.species).trim().slice(0, 80);
    if (body.notes !== undefined) patch.notes = String(body.notes).trim().slice(0, 500);
    if (body.dry_raw !== undefined) patch.dry_raw = clampInt(body.dry_raw, 100, 4095, dev.dry_raw);
    if (body.wet_raw !== undefined) patch.wet_raw = clampInt(body.wet_raw, 100, 4095, dev.wet_raw);
    if (body.diffuser_factor !== undefined) {
      patch.diffuser_factor = clampNum(body.diffuser_factor, 0.5, 5.0, dev.diffuser_factor);
    }
    if (body.moisture_alert_pct !== undefined) {
      patch.moisture_alert_pct = clampInt(body.moisture_alert_pct, 5, 80, dev.moisture_alert_pct);
    }
    if (body.moisture_ideal_min_pct !== undefined) {
      patch.moisture_ideal_min_pct = clampInt(body.moisture_ideal_min_pct, 5, 90, dev.moisture_ideal_min_pct);
    }
    if (body.moisture_ideal_max_pct !== undefined) {
      patch.moisture_ideal_max_pct = clampInt(body.moisture_ideal_max_pct, 10, 100, dev.moisture_ideal_max_pct);
    }
    const lp = parseLightProfile(body.light_profile);
    if (lp) patch.light_profile = lp;
    if (body.lux_min !== undefined) patch.lux_min = clampInt(body.lux_min, 0, 65000, dev.lux_min);
    if (body.lux_max !== undefined) patch.lux_max = clampInt(body.lux_max, 100, 65535, dev.lux_max);
    if (body.battery_alert_pct !== undefined) {
      patch.battery_alert_pct = clampInt(body.battery_alert_pct, 5, 50, dev.battery_alert_pct);
    }
    if (body.sleep_interval_sec !== undefined) {
      patch.sleep_interval_sec = clampInt(body.sleep_interval_sec, 300, 86400, dev.sleep_interval_sec);
    }
    const updated = await updateTenantDevice(env.DB, session.tenant_id, deviceId, patch);
    return jsonResponse({ ok: true, device: serializeDevice(updated!, nowSec) });
  }

  if (subPath === "" && method === "DELETE") {
    await deleteTenantDevice(env.DB, session.tenant_id, deviceId);
    if (env.PHOTOS && dev.photo_key) {
      await env.PHOTOS.delete(dev.photo_key);
    }
    return jsonResponse({ ok: true });
  }

  if (subPath === "/calibrate" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const mode = String(body.mode || "manual");
    const patch: Parameters<typeof updateTenantDevice>[3] = {};
    if (mode === "set_dry_from_latest") {
      if (dev.last_moisture_raw === null) return errorResponse("No raw moisture reading recorded yet", 400);
      patch.dry_raw = dev.last_moisture_raw;
    } else if (mode === "set_wet_from_latest") {
      if (dev.last_moisture_raw === null) return errorResponse("No raw moisture reading recorded yet", 400);
      patch.wet_raw = dev.last_moisture_raw;
    } else {
      if (body.dry_raw !== undefined) patch.dry_raw = clampInt(body.dry_raw, 100, 4095, dev.dry_raw);
      if (body.wet_raw !== undefined) patch.wet_raw = clampInt(body.wet_raw, 100, 4095, dev.wet_raw);
      if (body.diffuser_factor !== undefined) {
        patch.diffuser_factor = clampNum(body.diffuser_factor, 0.5, 5.0, dev.diffuser_factor);
      }
    }
    const updated = await updateTenantDevice(env.DB, session.tenant_id, deviceId, patch);
    return jsonResponse({ ok: true, device: serializeDevice(updated!, nowSec) });
  }

  if (subPath === "/repair" && method === "POST") {
    const expiresAt = await openDeviceRepair(env.DB, session.tenant_id, deviceId, 900);
    return jsonResponse({ ok: true, claim_expires_at: expiresAt });
  }

  if (subPath === "/unclaim" && method === "POST") {
    await unclaimDevice(env.DB, session.tenant_id, deviceId);
    return jsonResponse({ ok: true });
  }

  if (subPath === "/telemetry" && method === "GET") {
    const url = new URL(request.url);
    const hours = clampInt(url.searchParams.get("hours"), 1, 24 * 90, 168);
    const limit = clampInt(url.searchParams.get("limit"), 10, 1000, 300);
    const readings = await queryDeviceTelemetry(env.DB, session.tenant_id, deviceId, { hours, limit });
    const luxEval = evaluateLuxExposure(
      readings.map((r) => r.lux_compensated),
      dev.lux_min,
      dev.lux_max
    );
    return jsonResponse({
      device_id: deviceId,
      hours,
      readings,
      lux_evaluation: luxEval,
    });
  }

  if (subPath === "/simulate" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const scenario = String(body.scenario || "normal");
    let rawMoisture = clampInt(body.moisture_raw, 100, 4095, dev.last_moisture_raw ?? 1900);
    if (scenario === "watered") {
      rawMoisture = dev.wet_raw + Math.round((dev.dry_raw - dev.wet_raw) * 0.15);
    } else if (scenario === "thirsty") {
      rawMoisture = dev.dry_raw - Math.round((dev.dry_raw - dev.wet_raw) * 0.12);
    } else if (body.moisture_raw === undefined) {
      rawMoisture = Math.max(dev.wet_raw, Math.min(dev.dry_raw, rawMoisture + 45));
    }

    const luxRaw = clampNum(body.lux, 0, 65535, 1800);
    const batteryMv = clampInt(body.battery_mv, 1800, 3500, dev.last_battery_mv ?? 2980);

    const recorded = await recordTelemetryReading(
      env.DB,
      dev,
      {
        moisture_raw: rawMoisture,
        lux: luxRaw,
        battery_mv: batteryMv,
        rssi: -56,
        wake_reason: "button",
        firmware_version: dev.fw_version || "sim-1.0.0",
      },
      nowSec
    );
    const updatedDev = (await getTenantDevice(env.DB, session.tenant_id, deviceId))!;
    const newAlerts = await evaluateDeviceAlerts(env.DB, updatedDev, nowSec);
    return jsonResponse({
      ok: true,
      recorded,
      new_alerts: newAlerts,
      device: serializeDevice(updatedDev, nowSec),
    });
  }

  if (subPath === "/photo" && method === "PUT") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }
    const dataUrl = String(body.data_url || "").trim();
    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return errorResponse("Valid base64 JPEG/PNG/WebP data_url is required", 400);
    if (dataUrl.length > 1_500_000) return errorResponse("Photo exceeds 1 MB limit", 400);

    if (env.PHOTOS) {
      const mime = match[1];
      const bin = atob(match[2]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const key = `${session.tenant_id}/${deviceId}-${nowSec}`;
      await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: mime } });
      await updateDevicePhoto(env.DB, session.tenant_id, deviceId, { photoKey: key, photoDataUrl: null });
    } else {
      await updateDevicePhoto(env.DB, session.tenant_id, deviceId, { photoKey: null, photoDataUrl: dataUrl });
    }
    return jsonResponse({ ok: true, photo_url: `/api/devices/${encodeURIComponent(deviceId)}/photo` });
  }

  if (subPath === "/photo" && method === "GET") {
    if (dev.photo_key && env.PHOTOS) {
      const obj = await env.PHOTOS.get(dev.photo_key);
      if (!obj) return errorResponse("Photo not found", 404);
      const contentType = obj.httpMetadata?.contentType || "image/jpeg";
      return new Response(obj.body, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
    if (dev.photo_data_url) {
      const match = dev.photo_data_url.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
      if (match) {
        const bin = atob(match[2]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": match[1],
            "Cache-Control": "private, max-age=3600",
          },
        });
      }
    }
    return errorResponse("No photo for this plant", 404);
  }

  if (subPath === "/photo" && method === "DELETE") {
    if (dev.photo_key && env.PHOTOS) {
      await env.PHOTOS.delete(dev.photo_key);
    }
    await updateDevicePhoto(env.DB, session.tenant_id, deviceId, { photoKey: null, photoDataUrl: null });
    return jsonResponse({ ok: true });
  }

  return null;
}
