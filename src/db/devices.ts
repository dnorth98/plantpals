import { computeMoisturePct, LIGHT_PROFILES } from "../lib/calibration.js";
import { sha256Hex } from "../lib/crypto.js";
import type { DeviceRow, LightProfile } from "../types.js";

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

const DEVICE_COLUMNS =
  "device_id, tenant_id, parent_device_id, probe_channel, hardware_type, max_probes, token_hash, claim_code_hash, claim_expires_at, claimed_at, " +
  "plant_name, room, species, notes, photo_key, photo_data_url, is_demo, " +
  "dry_raw, wet_raw, diffuser_factor, moisture_alert_pct, moisture_ideal_min_pct, moisture_ideal_max_pct, " +
  "light_profile, lux_min, lux_max, battery_alert_pct, sleep_interval_sec, " +
  "fw_version, last_seen, last_moisture_raw, last_moisture_pct, last_lux, " +
  "last_battery_mv, last_battery_pct, last_rssi, last_wake_reason, created_at, updated_at";

export async function getDeviceById(db: D1Database, deviceId: string): Promise<DeviceRow | null> {
  return (
    (await db
      .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE device_id = ?`)
      .bind(deviceId)
      .first<DeviceRow>()) || null
  );
}

export async function getTenantDevice(
  db: D1Database,
  tenantId: string,
  deviceId: string
): Promise<DeviceRow | null> {
  return (
    (await db
      .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE device_id = ? AND tenant_id = ?`)
      .bind(deviceId, tenantId)
      .first<DeviceRow>()) || null
  );
}

export async function listTenantDevices(db: D1Database, tenantId: string): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE tenant_id = ? ORDER BY created_at ASC`)
    .bind(tenantId)
    .all<DeviceRow>();
  return results || [];
}

export interface ClaimDeviceInput {
  tenantId: string;
  deviceId: string;
  claimCode?: string;
  plantName?: string;
  room?: string;
  species?: string;
  notes?: string;
  dryRaw?: number;
  wetRaw?: number;
  diffuserFactor?: number;
  moistureAlertPct?: number;
  moistureIdealMinPct?: number;
  moistureIdealMaxPct?: number;
  lightProfile?: LightProfile;
  luxMin?: number;
  luxMax?: number;
  batteryAlertPct?: number;
  sleepIntervalSec?: number;
  hardwareType?: "standalone" | "cluster";
  maxProbes?: number;
}

export async function claimDevice(db: D1Database, input: ClaimDeviceInput): Promise<DeviceRow> {
  const existing = await getDeviceById(db, input.deviceId);
  if (existing && existing.tenant_id && existing.tenant_id !== input.tenantId) {
    throw new ConflictError("This device is already claimed by another household.");
  }

  const now = Math.floor(Date.now() / 1000);
  const claimExpiresAt = now + 900; // 15-minute bootstrap window
  const claimCodeHash = input.claimCode?.trim() ? await sha256Hex(input.claimCode.trim()) : null;

  const lp: LightProfile = input.lightProfile || existing?.light_profile || "indirect";
  const lpDefaults = LIGHT_PROFILES[lp];
  const plantName = (input.plantName ?? existing?.plant_name ?? "My Plant").trim().slice(0, 60) || "My Plant";
  const room = (input.room ?? existing?.room ?? "").trim().slice(0, 48);
  const species = (input.species ?? existing?.species ?? "").trim().slice(0, 80);
  const notes = (input.notes ?? existing?.notes ?? "").trim().slice(0, 500);
  const dryRaw = input.dryRaw ?? existing?.dry_raw ?? 2600;
  const wetRaw = input.wetRaw ?? existing?.wet_raw ?? 1200;
  const diffuserFactor = input.diffuserFactor ?? existing?.diffuser_factor ?? 1.2;
  const moistureAlertPct = input.moistureAlertPct ?? existing?.moisture_alert_pct ?? 30;
  const moistureIdealMinPct = input.moistureIdealMinPct ?? existing?.moisture_ideal_min_pct ?? 35;
  const moistureIdealMaxPct = input.moistureIdealMaxPct ?? existing?.moisture_ideal_max_pct ?? 70;
  const luxMin = input.luxMin ?? existing?.lux_min ?? lpDefaults.lux_min;
  const luxMax = input.luxMax ?? existing?.lux_max ?? lpDefaults.lux_max;
  const batteryAlertPct = input.batteryAlertPct ?? existing?.battery_alert_pct ?? 20;
  const sleepIntervalSec = input.sleepIntervalSec ?? existing?.sleep_interval_sec ?? 7200;
  const hardwareType: "standalone" | "cluster" =
    input.hardwareType || (existing?.hardware_type === "standalone" ? "standalone" : "cluster");
  const maxProbes =
    hardwareType === "cluster"
      ? Math.max(2, Math.min(8, input.maxProbes ?? (existing?.max_probes && existing.max_probes >= 2 ? existing.max_probes : 4)))
      : 1;

  if (!existing) {
    await db
      .prepare(
        "INSERT INTO devices (" +
          "device_id, tenant_id, hardware_type, max_probes, token_hash, claim_code_hash, claim_expires_at, claimed_at, " +
          "plant_name, room, species, notes, dry_raw, wet_raw, diffuser_factor, " +
          "moisture_alert_pct, moisture_ideal_min_pct, moisture_ideal_max_pct, " +
          "light_profile, lux_min, lux_max, battery_alert_pct, sleep_interval_sec, created_at, updated_at" +
          ") VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(
        input.deviceId,
        input.tenantId,
        hardwareType,
        maxProbes,
        claimCodeHash,
        claimExpiresAt,
        plantName,
        room,
        species,
        notes,
        dryRaw,
        wetRaw,
        diffuserFactor,
        moistureAlertPct,
        moistureIdealMinPct,
        moistureIdealMaxPct,
        lp,
        luxMin,
        luxMax,
        batteryAlertPct,
        sleepIntervalSec,
        now,
        now
      )
      .run();
  } else {
    const keepToken = existing.tenant_id === input.tenantId ? existing.token_hash : null;
    await db
      .prepare(
        "UPDATE devices SET " +
          "tenant_id = ?, hardware_type = ?, max_probes = ?, token_hash = ?, claim_code_hash = ?, claim_expires_at = ?, " +
          "plant_name = ?, room = ?, species = ?, notes = ?, dry_raw = ?, wet_raw = ?, diffuser_factor = ?, " +
          "moisture_alert_pct = ?, moisture_ideal_min_pct = ?, moisture_ideal_max_pct = ?, " +
          "light_profile = ?, lux_min = ?, lux_max = ?, battery_alert_pct = ?, sleep_interval_sec = ?, updated_at = ? " +
          "WHERE device_id = ?"
      )
      .bind(
        input.tenantId,
        hardwareType,
        maxProbes,
        keepToken,
        claimCodeHash,
        keepToken ? null : claimExpiresAt,
        plantName,
        room,
        species,
        notes,
        dryRaw,
        wetRaw,
        diffuserFactor,
        moistureAlertPct,
        moistureIdealMinPct,
        moistureIdealMaxPct,
        lp,
        luxMin,
        luxMax,
        batteryAlertPct,
        sleepIntervalSec,
        now,
        input.deviceId
      )
      .run();
  }

  return (await getTenantDevice(db, input.tenantId, input.deviceId))!;
}

export async function completeDeviceBootstrap(
  db: D1Database,
  deviceId: string,
  tokenHash: string,
  fwVersion: string | null
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      "UPDATE devices SET token_hash = ?, claim_code_hash = NULL, claim_expires_at = NULL, claimed_at = COALESCE(claimed_at, ?), fw_version = COALESCE(?, fw_version), last_seen = ?, updated_at = ? WHERE device_id = ?"
    )
    .bind(tokenHash, now, fwVersion, now, now, deviceId)
    .run();
}

export async function touchDeviceBootstrap(
  db: D1Database,
  deviceId: string,
  fwVersion: string | null
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      "UPDATE devices SET fw_version = COALESCE(?, fw_version), last_seen = ?, updated_at = ? WHERE device_id = ?"
    )
    .bind(fwVersion, now, now, deviceId)
    .run();
}

export async function openDeviceRepair(
  db: D1Database,
  tenantId: string,
  deviceId: string,
  ttlSec = 900
): Promise<number | null> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + ttlSec;
  const res = await db
    .prepare(
      "UPDATE devices SET token_hash = NULL, claim_code_hash = NULL, claim_expires_at = ?, updated_at = ? WHERE device_id = ? AND tenant_id = ?"
    )
    .bind(expiresAt, now, deviceId, tenantId)
    .run();
  return Number(res.meta?.changes || 0) > 0 ? expiresAt : null;
}

export async function upgradeDeviceToCluster(
  db: D1Database,
  deviceId: string,
  minMaxProbes = 4
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const clamped = Math.max(2, Math.min(8, minMaxProbes));
  await db
    .prepare(
      "UPDATE devices SET hardware_type = 'cluster', max_probes = CASE WHEN max_probes < ? THEN ? ELSE max_probes END, updated_at = ? WHERE device_id = ? AND parent_device_id IS NULL"
    )
    .bind(clamped, clamped, now, deviceId)
    .run();
}

export function makeSatelliteDeviceId(parentDeviceId: string, channel: number): string {
  return `${parentDeviceId}-p${channel}`;
}

export async function listChildProbes(
  db: D1Database,
  tenantId: string,
  parentDeviceId: string
): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${DEVICE_COLUMNS} FROM devices WHERE tenant_id = ? AND parent_device_id = ? ORDER BY probe_channel ASC`
    )
    .bind(tenantId, parentDeviceId)
    .all<DeviceRow>();
  return results || [];
}

export interface SatelliteProbeInput {
  plantName?: string;
  room?: string;
  species?: string;
  notes?: string;
  lightProfile?: LightProfile;
  moistureAlertPct?: number;
  luxMin?: number;
  luxMax?: number;
}

export async function ensureSatelliteProbe(
  db: D1Database,
  parent: DeviceRow,
  channel: number,
  opts?: SatelliteProbeInput
): Promise<{ device: DeviceRow; created: boolean }> {
  if (!parent.tenant_id) {
    throw new Error("Parent device is not assigned to a household");
  }
  if (parent.parent_device_id) {
    throw new Error("Cannot attach a satellite probe to another satellite probe");
  }
  if (!Number.isInteger(channel) || channel < 2 || channel > 8) {
    throw new Error("Satellite probe channel must be an integer between 2 and 8");
  }

  const satId = makeSatelliteDeviceId(parent.device_id, channel);
  const existing = await getDeviceById(db, satId);
  if (existing && existing.tenant_id && existing.tenant_id !== parent.tenant_id) {
    throw new ConflictError("Satellite probe ID is already claimed by another household.");
  }

  const now = Math.floor(Date.now() / 1000);
  if (existing && existing.tenant_id === parent.tenant_id) {
    if (opts && Object.values(opts).some((v) => v !== undefined)) {
      const updated = await updateTenantDevice(db, parent.tenant_id, satId, {
        plant_name: opts.plantName?.trim().slice(0, 60) || undefined,
        room: opts.room !== undefined ? opts.room.trim().slice(0, 48) : undefined,
        species: opts.species !== undefined ? opts.species.trim().slice(0, 80) : undefined,
        notes: opts.notes !== undefined ? opts.notes.trim().slice(0, 500) : undefined,
        light_profile: opts.lightProfile,
        moisture_alert_pct: opts.moistureAlertPct,
        lux_min: opts.luxMin,
        lux_max: opts.luxMax,
      });
      return { device: updated || existing, created: false };
    }
    return { device: existing, created: false };
  }

  const lp: LightProfile = opts?.lightProfile || parent.light_profile || "indirect";
  const lpDefaults = LIGHT_PROFILES[lp];
  const defaultName = `${(parent.room || parent.plant_name || "Plant").trim()} Sprout ${channel - 1}`.slice(0, 60);
  const plantName = opts?.plantName?.trim().slice(0, 60) || defaultName;
  const room = (opts?.room ?? parent.room ?? "").trim().slice(0, 48);
  const species = (opts?.species ?? "").trim().slice(0, 80);
  const notes = (opts?.notes ?? "").trim().slice(0, 500);
  const moistureAlertPct = opts?.moistureAlertPct ?? 30;
  const luxMin = opts?.luxMin ?? lpDefaults.lux_min;
  const luxMax = opts?.luxMax ?? lpDefaults.lux_max;

  if (!existing) {
    await db
      .prepare(
        "INSERT INTO devices (" +
          "device_id, tenant_id, parent_device_id, probe_channel, hardware_type, max_probes, token_hash, claim_code_hash, claim_expires_at, claimed_at, " +
          "plant_name, room, species, notes, dry_raw, wet_raw, diffuser_factor, " +
          "moisture_alert_pct, moisture_ideal_min_pct, moisture_ideal_max_pct, " +
          "light_profile, lux_min, lux_max, battery_alert_pct, sleep_interval_sec, created_at, updated_at" +
          ") VALUES (?, ?, ?, ?, 'child', 0, NULL, NULL, NULL, ?, ?, ?, ?, ?, 2600, 1200, ?, ?, 35, 70, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(
        satId,
        parent.tenant_id,
        parent.device_id,
        channel,
        now,
        plantName,
        room,
        species,
        notes,
        parent.diffuser_factor,
        moistureAlertPct,
        lp,
        luxMin,
        luxMax,
        parent.battery_alert_pct,
        parent.sleep_interval_sec,
        now,
        now
      )
      .run();
  } else {
    await db
      .prepare(
        "UPDATE devices SET " +
          "tenant_id = ?, parent_device_id = ?, probe_channel = ?, hardware_type = 'child', max_probes = 0, token_hash = NULL, claim_code_hash = NULL, claim_expires_at = NULL, claimed_at = ?, " +
          "plant_name = ?, room = ?, species = ?, notes = ?, diffuser_factor = ?, moisture_alert_pct = ?, " +
          "light_profile = ?, lux_min = ?, lux_max = ?, battery_alert_pct = ?, sleep_interval_sec = ?, updated_at = ? " +
          "WHERE device_id = ?"
      )
      .bind(
        parent.tenant_id,
        parent.device_id,
        channel,
        now,
        plantName,
        room,
        species,
        notes,
        parent.diffuser_factor,
        moistureAlertPct,
        lp,
        luxMin,
        luxMax,
        parent.battery_alert_pct,
        parent.sleep_interval_sec,
        now,
        satId
      )
      .run();
  }

  return { device: (await getTenantDevice(db, parent.tenant_id, satId))!, created: true };
}

export async function unclaimDevice(db: D1Database, tenantId: string, deviceId: string): Promise<boolean> {
  const dev = await getTenantDevice(db, tenantId, deviceId);
  if (!dev) return false;
  const now = Math.floor(Date.now() / 1000);
  if (dev.parent_device_id) {
    await db.batch([
      db
        .prepare(
          "UPDATE devices SET tenant_id = NULL, parent_device_id = NULL, token_hash = NULL, claim_code_hash = NULL, claim_expires_at = NULL, updated_at = ? WHERE device_id = ? AND tenant_id = ?"
        )
        .bind(now, deviceId, tenantId),
      db.prepare("DELETE FROM alerts WHERE device_id = ? AND tenant_id = ?").bind(deviceId, tenantId),
    ]);
  } else {
    await db.batch([
      db
        .prepare(
          "UPDATE devices SET tenant_id = NULL, parent_device_id = NULL, token_hash = NULL, claim_code_hash = NULL, claim_expires_at = NULL, updated_at = ? WHERE tenant_id = ? AND (device_id = ? OR parent_device_id = ?)"
        )
        .bind(now, tenantId, deviceId, deviceId),
      db
        .prepare(
          "DELETE FROM alerts WHERE tenant_id = ? AND (device_id = ? OR device_id IN (SELECT device_id FROM devices WHERE parent_device_id = ?))"
        )
        .bind(tenantId, deviceId, deviceId),
    ]);
  }
  return true;
}

export async function deleteTenantDevice(db: D1Database, tenantId: string, deviceId: string): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM devices WHERE device_id = ? AND tenant_id = ?")
    .bind(deviceId, tenantId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}

export async function updateTenantDevice(
  db: D1Database,
  tenantId: string,
  deviceId: string,
  patch: Partial<{
    plant_name: string;
    room: string;
    species: string;
    notes: string;
    dry_raw: number;
    wet_raw: number;
    diffuser_factor: number;
    moisture_alert_pct: number;
    moisture_ideal_min_pct: number;
    moisture_ideal_max_pct: number;
    light_profile: LightProfile;
    lux_min: number;
    lux_max: number;
    battery_alert_pct: number;
    sleep_interval_sec: number;
  }>
): Promise<DeviceRow | null> {
  const current = await getTenantDevice(db, tenantId, deviceId);
  if (!current) return null;

  const sets: string[] = [];
  const params: unknown[] = [];
  const allowedKeys = [
    "plant_name",
    "room",
    "species",
    "notes",
    "dry_raw",
    "wet_raw",
    "diffuser_factor",
    "moisture_alert_pct",
    "moisture_ideal_min_pct",
    "moisture_ideal_max_pct",
    "light_profile",
    "lux_min",
    "lux_max",
    "battery_alert_pct",
    "sleep_interval_sec",
  ] as const;

  for (const key of allowedKeys) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(patch[key]);
    }
  }

  const nextDry = patch.dry_raw ?? current.dry_raw;
  const nextWet = patch.wet_raw ?? current.wet_raw;
  if (
    (patch.dry_raw !== undefined || patch.wet_raw !== undefined) &&
    current.last_moisture_raw !== null
  ) {
    sets.push("last_moisture_pct = ?");
    params.push(computeMoisturePct(current.last_moisture_raw, nextDry, nextWet));
  }

  if (!sets.length) return current;
  sets.push("updated_at = ?");
  params.push(Math.floor(Date.now() / 1000), deviceId, tenantId);

  await db
    .prepare(`UPDATE devices SET ${sets.join(", ")} WHERE device_id = ? AND tenant_id = ?`)
    .bind(...params)
    .run();

  return getTenantDevice(db, tenantId, deviceId);
}

export async function updateDevicePhoto(
  db: D1Database,
  tenantId: string,
  deviceId: string,
  opts: { photoKey: string | null; photoDataUrl: string | null }
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const res = await db
    .prepare(
      "UPDATE devices SET photo_key = ?, photo_data_url = ?, updated_at = ? WHERE device_id = ? AND tenant_id = ?"
    )
    .bind(opts.photoKey, opts.photoDataUrl, now, deviceId, tenantId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}
