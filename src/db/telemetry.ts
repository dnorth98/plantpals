import {
  computeBatteryPct,
  computeCompensatedLux,
  computeDeviceHealth,
  computeMoisturePct,
} from "../lib/calibration.js";
import { generateId } from "../lib/crypto.js";
import { isEmailConfigured, sendAlertEmail } from "../lib/email.js";
import type { AlertRow, AlertSeverity, AlertType, DeviceRow, Env, TelemetryRow } from "../types.js";

export interface IngestPayload {
  moisture_raw: number;
  lux?: number | null;
  lux_compensated_by_fw?: boolean;
  battery_mv?: number | null;
  rssi?: number | null;
  wake_reason?: string | null;
  firmware_version?: string | null;
  ts?: number | null;
}

export async function recordTelemetryReading(
  db: D1Database,
  device: DeviceRow,
  payload: IngestPayload,
  nowSec: number
): Promise<{
  moisture_pct: number;
  lux_compensated: number | null;
  battery_pct: number | null;
  ts: number;
}> {
  if (!device.tenant_id) {
    throw new Error("Device is not assigned to a household");
  }
  const ts =
    payload.ts && Number.isFinite(payload.ts) && payload.ts > 1_600_000_000 && payload.ts <= nowSec + 300
      ? Math.floor(payload.ts)
      : nowSec;
  const moisturePct = computeMoisturePct(payload.moisture_raw, device.dry_raw, device.wet_raw);
  const luxComp = computeCompensatedLux(
    payload.lux ?? null,
    device.diffuser_factor,
    Boolean(payload.lux_compensated_by_fw)
  );
  const batteryPct = computeBatteryPct(payload.battery_mv ?? null);
  const fw = payload.firmware_version ? String(payload.firmware_version).slice(0, 32) : device.fw_version;
  const wakeReason = payload.wake_reason ? String(payload.wake_reason).slice(0, 32) : null;

  await db.batch([
    db
      .prepare(
        "INSERT INTO telemetry (tenant_id, device_id, ts, moisture_raw, moisture_pct, lux_raw, lux_compensated, battery_mv, battery_pct, rssi, wake_reason, fw_version) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(
        device.tenant_id,
        device.device_id,
        ts,
        Math.round(payload.moisture_raw),
        moisturePct,
        payload.lux ?? null,
        luxComp,
        payload.battery_mv ?? null,
        batteryPct,
        payload.rssi ?? null,
        wakeReason,
        fw
      ),
    db
      .prepare(
        "UPDATE devices SET " +
          "last_seen = ?, last_moisture_raw = ?, last_moisture_pct = ?, last_lux = COALESCE(?, last_lux), " +
          "last_battery_mv = COALESCE(?, last_battery_mv), last_battery_pct = COALESCE(?, last_battery_pct), " +
          "last_rssi = COALESCE(?, last_rssi), last_wake_reason = COALESCE(?, last_wake_reason), " +
          "fw_version = COALESCE(?, fw_version), updated_at = ? " +
          "WHERE device_id = ? AND tenant_id = ?"
      )
      .bind(
        ts,
        Math.round(payload.moisture_raw),
        moisturePct,
        luxComp,
        payload.battery_mv ?? null,
        batteryPct,
        payload.rssi ?? null,
        wakeReason,
        fw,
        nowSec,
        device.device_id,
        device.tenant_id
      ),
  ]);

  return {
    moisture_pct: moisturePct,
    lux_compensated: luxComp,
    battery_pct: batteryPct,
    ts,
  };
}

export async function queryDeviceTelemetry(
  db: D1Database,
  tenantId: string,
  deviceId: string,
  opts: { hours?: number; limit?: number } = {}
): Promise<TelemetryRow[]> {
  const hours = Math.max(1, Math.min(24 * 90, opts.hours ?? 168));
  const limit = Math.max(1, Math.min(1000, opts.limit ?? 300));
  const since = Math.floor(Date.now() / 1000) - hours * 3600;
  const { results } = await db
    .prepare(
      "SELECT id, tenant_id, device_id, ts, moisture_raw, moisture_pct, lux_raw, lux_compensated, battery_mv, battery_pct, rssi, wake_reason, fw_version " +
        "FROM telemetry WHERE tenant_id = ? AND device_id = ? AND ts >= ? ORDER BY ts ASC LIMIT ?"
    )
    .bind(tenantId, deviceId, since, limit)
    .all<TelemetryRow>();
  return results || [];
}

async function ensureOrResolveAlert(
  db: D1Database,
  device: DeviceRow,
  spec: {
    alertType: AlertType;
    triggered: boolean;
    resolved: boolean;
    severity: AlertSeverity;
    message: string;
    valueNum: number | null;
    thresholdNum: number | null;
    nowSec: number;
  }
): Promise<AlertRow | null> {
  if (!device.tenant_id) return null;
  const existing = await db
    .prepare(
      "SELECT id, tenant_id, device_id, alert_type, severity, message, value_num, threshold_num, status, notified_at, created_at, resolved_at " +
        "FROM alerts WHERE device_id = ? AND tenant_id = ? AND alert_type = ? AND status IN ('active', 'acknowledged') LIMIT 1"
    )
    .bind(device.device_id, device.tenant_id, spec.alertType)
    .first<AlertRow>();

  if (spec.triggered) {
    if (existing) return null; // Deduplicate active alert
    const id = generateId("alt");
    await db
      .prepare(
        "INSERT INTO alerts (id, tenant_id, device_id, alert_type, severity, message, value_num, threshold_num, status, created_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)"
      )
      .bind(
        id,
        device.tenant_id,
        device.device_id,
        spec.alertType,
        spec.severity,
        spec.message,
        spec.valueNum,
        spec.thresholdNum,
        spec.nowSec
      )
      .run();
    return {
      id,
      tenant_id: device.tenant_id,
      device_id: device.device_id,
      alert_type: spec.alertType,
      severity: spec.severity,
      message: spec.message,
      value_num: spec.valueNum,
      threshold_num: spec.thresholdNum,
      status: "active",
      notified_at: null,
      created_at: spec.nowSec,
      resolved_at: null,
      plant_name: device.plant_name,
    };
  }

  if (spec.resolved && existing) {
    await db
      .prepare("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?")
      .bind(spec.nowSec, existing.id)
      .run();
  }
  return null;
}

export async function evaluateDeviceAlerts(
  db: D1Database,
  device: DeviceRow,
  nowSec: number
): Promise<AlertRow[]> {
  if (!device.tenant_id) return [];
  const created: AlertRow[] = [];

  // 1. Low moisture
  if (device.last_moisture_pct !== null) {
    const m = Number(device.last_moisture_pct);
    const thresh = Number(device.moisture_alert_pct);
    const alert = await ensureOrResolveAlert(db, device, {
      alertType: "low_moisture",
      triggered: m < thresh,
      resolved: m >= thresh + 5,
      severity: m < Math.max(10, thresh - 10) ? "critical" : "warning",
      message: `${device.plant_name} soil moisture is ${m}% (below ${thresh}% threshold).`,
      valueNum: m,
      thresholdNum: thresh,
      nowSec,
    });
    if (alert) created.push(alert);
  }

  // 2. Low battery
  if (device.last_battery_pct !== null) {
    const b = Number(device.last_battery_pct);
    const thresh = Number(device.battery_alert_pct);
    const alert = await ensureOrResolveAlert(db, device, {
      alertType: "low_battery",
      triggered: b < thresh,
      resolved: b >= thresh + 5,
      severity: b <= 10 ? "critical" : "warning",
      message: `${device.plant_name} sensor battery is low (${b}%).`,
      valueNum: b,
      thresholdNum: thresh,
      nowSec,
    });
    if (alert) created.push(alert);
  }

  // 3. Offline check (only for paired, satellite, or demo devices that have checked in at least once)
  if ((device.token_hash || device.parent_device_id || device.is_demo) && device.last_seen !== null) {
    const health = computeDeviceHealth(device, nowSec);
    const alert = await ensureOrResolveAlert(db, device, {
      alertType: "device_offline",
      triggered: !health.online,
      resolved: health.online,
      severity: "info",
      message: `${device.plant_name} sensor has not checked in recently.`,
      valueNum: health.overdue_sec,
      thresholdNum: device.sleep_interval_sec * 2,
      nowSec,
    });
    if (alert) created.push(alert);
  }

  return created;
}

export async function evaluateAllTenantAlerts(
  db: D1Database,
  env: Env,
  nowSec: number,
  onlyTenantId?: string
): Promise<{ evaluated_devices: number; new_alerts: number }> {
  const query = onlyTenantId
    ? db
        .prepare("SELECT * FROM devices WHERE tenant_id = ?")
        .bind(onlyTenantId)
    : db.prepare("SELECT * FROM devices WHERE tenant_id IS NOT NULL");
  const { results } = await query.all<DeviceRow>();
  const devices = results || [];

  const byTenant = new Map<string, AlertRow[]>();
  let newAlerts = 0;

  for (const dev of devices) {
    const created = await evaluateDeviceAlerts(db, dev, nowSec);
    if (created.length > 0 && dev.tenant_id) {
      newAlerts += created.length;
      const list = byTenant.get(dev.tenant_id) || [];
      list.push(...created);
      byTenant.set(dev.tenant_id, list);
    }
  }

  if (isEmailConfigured(env) && byTenant.size > 0) {
    const appUrl = String(env.APP_URL || "https://plantpals.fromthenorth.ca").replace(/\/+$/, "");
    for (const [tenantId, alerts] of byTenant.entries()) {
      const tenant = await db
        .prepare("SELECT name FROM tenants WHERE id = ?")
        .bind(tenantId)
        .first<{ name: string }>();
      const { results: recipients } = await db
        .prepare(
          "SELECT u.email FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND u.email_alerts_enabled = 1"
        )
        .bind(tenantId)
        .all<{ email: string }>();
      for (const r of recipients || []) {
        await sendAlertEmail(env, {
          toEmail: r.email,
          householdName: tenant?.name || "PlantPals Household",
          alerts,
          appUrl,
        });
      }
      for (const a of alerts) {
        await db.prepare("UPDATE alerts SET notified_at = ? WHERE id = ?").bind(nowSec, a.id).run();
      }
    }
  }

  return { evaluated_devices: devices.length, new_alerts: newAlerts };
}

export async function listTenantAlerts(
  db: D1Database,
  tenantId: string,
  statusFilter: "active" | "all" = "active"
): Promise<AlertRow[]> {
  const statusClause = statusFilter === "active" ? "AND a.status = 'active'" : "";
  const { results } = await db
    .prepare(
      `SELECT a.id, a.tenant_id, a.device_id, a.alert_type, a.severity, a.message, a.value_num, a.threshold_num, a.status, a.notified_at, a.created_at, a.resolved_at, d.plant_name ` +
        `FROM alerts a LEFT JOIN devices d ON d.device_id = a.device_id ` +
        `WHERE a.tenant_id = ? ${statusClause} ORDER BY a.created_at DESC LIMIT 100`
    )
    .bind(tenantId)
    .all<AlertRow>();
  return results || [];
}

export async function acknowledgeAlert(
  db: D1Database,
  tenantId: string,
  alertId: string
): Promise<boolean> {
  const res = await db
    .prepare("UPDATE alerts SET status = 'acknowledged' WHERE id = ? AND tenant_id = ? AND status = 'active'")
    .bind(alertId, tenantId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}

export async function savePushSubscription(
  db: D1Database,
  opts: { tenantId: string; userId: string; endpoint: string; p256dh: string; authKey: string }
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const id = generateId("psh");
  await db
    .prepare(
      "INSERT INTO push_subscriptions (id, tenant_id, user_id, endpoint, p256dh, auth_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(endpoint) DO UPDATE SET tenant_id = excluded.tenant_id, user_id = excluded.user_id, p256dh = excluded.p256dh, auth_key = excluded.auth_key"
    )
    .bind(id, opts.tenantId, opts.userId, opts.endpoint, opts.p256dh, opts.authKey, now)
    .run();
}

export async function deletePushSubscription(
  db: D1Database,
  tenantId: string,
  endpoint: string
): Promise<void> {
  await db
    .prepare("DELETE FROM push_subscriptions WHERE tenant_id = ? AND endpoint = ?")
    .bind(tenantId, endpoint)
    .run();
}

export async function seedDemoHouseholdData(
  db: D1Database,
  tenantId: string,
  nowSec: number
): Promise<{ seeded_devices: number }> {
  const short = tenantId.replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase() || "demo";
  const specs = [
    {
      id: `demo_${short}_monstera`,
      plant_name: "Monstera Deliciosa",
      room: "Living Room",
      species: "Monstera deliciosa",
      notes: "South-west window, mist leaves weekly.",
      light_profile: "bright_indirect",
      lux_min: 2500,
      lux_max: 15000,
      moisture_alert_pct: 30,
      moisture_ideal_min_pct: 35,
      moisture_ideal_max_pct: 65,
      base_moisture: 58,
      base_lux: 6400,
      battery_mv: 3040,
      hardware_type: "cluster",
      max_probes: 4,
      parent_device_id: null as string | null,
      probe_channel: 1,
    },
    {
      id: `demo_${short}_monstera-p2`,
      plant_name: "Snake Plant",
      room: "Living Room",
      species: "Dracaena trifasciata",
      notes: "Attached Sprout probe plugged into Monstera's PlantPal.",
      light_profile: "bright_indirect",
      lux_min: 2500,
      lux_max: 15000,
      moisture_alert_pct: 15,
      moisture_ideal_min_pct: 15,
      moisture_ideal_max_pct: 40,
      base_moisture: 28,
      base_lux: 6400,
      battery_mv: 3040,
      hardware_type: "child",
      max_probes: 0,
      parent_device_id: `demo_${short}_monstera`,
      probe_channel: 2,
    },
    {
      id: `demo_${short}_fern`,
      plant_name: "Boston Fern",
      room: "Bathroom",
      species: "Nephrolepis exaltata",
      notes: "Likes steady moisture; check soil every 2 days.",
      light_profile: "indirect",
      lux_min: 800,
      lux_max: 4500,
      moisture_alert_pct: 45,
      moisture_ideal_min_pct: 50,
      moisture_ideal_max_pct: 80,
      base_moisture: 38, // Triggers low_moisture alert!
      base_lux: 1650,
      battery_mv: 2910,
      hardware_type: "cluster",
      max_probes: 4,
      parent_device_id: null as string | null,
      probe_channel: 1,
    },
    {
      id: `demo_${short}_pothos`,
      plant_name: "Golden Pothos",
      room: "Home Office",
      species: "Epipremnum aureum",
      notes: "Trailing on bookshelf.",
      light_profile: "indirect",
      lux_min: 800,
      lux_max: 5000,
      moisture_alert_pct: 25,
      moisture_ideal_min_pct: 30,
      moisture_ideal_max_pct: 60,
      base_moisture: 51,
      base_lux: 2200,
      battery_mv: 2820,
      hardware_type: "cluster",
      max_probes: 4,
      parent_device_id: null as string | null,
      probe_channel: 1,
    },
  ] as const;

  let seeded = 0;
  for (const s of specs) {
    const existing = await db
      .prepare("SELECT device_id FROM devices WHERE device_id = ?")
      .bind(s.id)
      .first();
    if (existing) continue;

    const dryRaw = 2600;
    const wetRaw = 1200;
    const lastBattPct = computeBatteryPct(s.battery_mv);
    const lastRaw = Math.round(dryRaw - (s.base_moisture / 100) * (dryRaw - wetRaw));

    await db
      .prepare(
        "INSERT INTO devices (" +
          "device_id, tenant_id, parent_device_id, probe_channel, hardware_type, max_probes, token_hash, claimed_at, plant_name, room, species, notes, is_demo, " +
          "dry_raw, wet_raw, diffuser_factor, moisture_alert_pct, moisture_ideal_min_pct, moisture_ideal_max_pct, " +
          "light_profile, lux_min, lux_max, battery_alert_pct, sleep_interval_sec, fw_version, " +
          "last_seen, last_moisture_raw, last_moisture_pct, last_lux, last_battery_mv, last_battery_pct, last_rssi, last_wake_reason, created_at, updated_at" +
          ") VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, 1.2, ?, ?, ?, ?, ?, ?, 20, 7200, 'demo-1.0.0', ?, ?, ?, ?, ?, ?, -58, 'timer', ?, ?)"
      )
      .bind(
        s.id,
        tenantId,
        s.parent_device_id,
        s.probe_channel,
        s.hardware_type,
        s.max_probes,
        nowSec - 7 * 86400,
        s.plant_name,
        s.room,
        s.species,
        s.notes,
        dryRaw,
        wetRaw,
        s.moisture_alert_pct,
        s.moisture_ideal_min_pct,
        s.moisture_ideal_max_pct,
        s.light_profile,
        s.lux_min,
        s.lux_max,
        nowSec - 600,
        lastRaw,
        s.base_moisture,
        s.base_lux,
        s.battery_mv,
        lastBattPct,
        nowSec - 7 * 86400,
        nowSec
      )
      .run();

    // Seed 7 days of 4-hour readings (42 points)
    const stmts: D1PreparedStatement[] = [];
    for (let i = 42; i >= 0; i--) {
      const ts = nowSec - i * 4 * 3600;
      const drift = (42 - i) * 0.35;
      const pct = Math.max(10, Math.min(95, Math.round((s.base_moisture + 14 - drift) * 10) / 10));
      const raw = Math.round(dryRaw - (pct / 100) * (dryRaw - wetRaw));
      const hour = new Date(ts * 1000).getUTCHours();
      const isDay = hour >= 12 && hour <= 23; // ~daytime in America/Toronto
      const lux = isDay ? Math.round(s.base_lux * (0.7 + ((i % 5) * 0.12))) : 8;
      stmts.push(
        db
          .prepare(
            "INSERT INTO telemetry (tenant_id, device_id, ts, moisture_raw, moisture_pct, lux_raw, lux_compensated, battery_mv, battery_pct, rssi, wake_reason, fw_version) " +
              "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, -58, 'timer', 'demo-1.0.0')"
          )
          .bind(tenantId, s.id, ts, raw, pct, Math.round(lux / 1.2), lux, s.battery_mv, lastBattPct)
      );
    }
    await db.batch(stmts);
    const dev = await db.prepare("SELECT * FROM devices WHERE device_id = ?").bind(s.id).first<DeviceRow>();
    if (dev) {
      await evaluateDeviceAlerts(db, dev, nowSec);
    }
    seeded++;
  }

  return { seeded_devices: seeded };
}
