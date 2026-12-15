import {
  completeDeviceBootstrap,
  ensureSatelliteProbe,
  getDeviceById,
  touchDeviceBootstrap,
  upgradeDeviceToCluster,
} from "../db/devices.js";
import { evaluateDeviceAlerts, recordTelemetryReading } from "../db/telemetry.js";
import { generateHexToken, sha256Hex, timingSafeEqualStr } from "../lib/crypto.js";
import { clampInt, clampNum, errorResponse, getAppOrigin, jsonResponse, parseBearerToken, sanitizeDeviceId } from "../lib/http.js";
import type { DeviceRow, Env } from "../types.js";

async function authenticateDeviceToken(
  db: D1Database,
  request: Request,
  claimedDeviceId: string
): Promise<{ ok: boolean; reason: string; device: DeviceRow | null }> {
  const token = parseBearerToken(request);
  const colonIdx = token.indexOf(":");
  if (!token || colonIdx <= 0) {
    return { ok: false, reason: "missing_or_malformed_token", device: null };
  }
  const tokDeviceId = sanitizeDeviceId(token.slice(0, colonIdx));
  const tokSecret = token.slice(colonIdx + 1).trim();
  if (!tokDeviceId || !tokSecret || (claimedDeviceId && tokDeviceId !== claimedDeviceId)) {
    return { ok: false, reason: "device_id_mismatch", device: null };
  }
  const dev = await getDeviceById(db, tokDeviceId);
  if (!dev || !dev.tenant_id || !dev.token_hash) {
    return { ok: false, reason: "device_not_paired", device: dev };
  }
  const providedHash = await sha256Hex(tokSecret);
  const valid = await timingSafeEqualStr(providedHash, dev.token_hash);
  if (!valid) {
    return { ok: false, reason: "invalid_secret", device: dev };
  }
  return { ok: true, reason: "ok", device: dev };
}

export async function handleDeviceApiRoutes(
  request: Request,
  env: Env,
  path: string,
  method: string
): Promise<Response | null> {
  if (path === "/api/device/bootstrap" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const deviceId = sanitizeDeviceId(body.device_id || request.headers.get("X-Device-ID"));
    if (!deviceId) {
      return errorResponse("Valid device_id is required", 400);
    }
    const fwVersion = body.firmware_version ? String(body.firmware_version).slice(0, 32) : null;
    const nowSec = Math.floor(Date.now() / 1000);
    const origin = getAppOrigin(request, env);

    // 1. Check if device already authenticates with its per-device secret
    const auth = await authenticateDeviceToken(env.DB, request, deviceId);
    if (auth.ok && auth.device) {
      await touchDeviceBootstrap(env.DB, deviceId, fwVersion);
      return jsonResponse({
        claimed: true,
        device_id: deviceId,
        ingest_url: `${origin}/api/ingest`,
        sleep_interval_sec: auth.device.sleep_interval_sec,
        firmware_version: env.LATEST_FW_VERSION || null,
        firmware_url: env.LATEST_FW_URL || null,
        config: {
          diffuser_factor: auth.device.diffuser_factor,
        },
      });
    }

    const dev = await getDeviceById(env.DB, deviceId);

    // 2. Active one-time claim window (claimed in web app, awaiting first device bootstrap)
    if (
      dev &&
      dev.tenant_id &&
      !dev.token_hash &&
      dev.claim_expires_at &&
      Number(dev.claim_expires_at) > nowSec
    ) {
      if (dev.claim_code_hash) {
        const providedCode = String(body.claim_code || "").trim();
        const providedHash = await sha256Hex(providedCode);
        if (!providedCode || !(await timingSafeEqualStr(providedHash, dev.claim_code_hash))) {
          return errorResponse("Invalid claim_code", 403);
        }
      }
      const newSecret = generateHexToken(32);
      const tokenHash = await sha256Hex(newSecret);
      await completeDeviceBootstrap(env.DB, deviceId, tokenHash, fwVersion);
      return jsonResponse({
        claimed: true,
        device_id: deviceId,
        device_secret: newSecret,
        ingest_url: `${origin}/api/ingest`,
        sleep_interval_sec: dev.sleep_interval_sec,
        firmware_version: env.LATEST_FW_VERSION || null,
        firmware_url: env.LATEST_FW_URL || null,
        config: {
          diffuser_factor: dev.diffuser_factor,
        },
      });
    }

    // 3. Unclaimed device: tell firmware to keep polling or show claim URL
    if (!dev || !dev.tenant_id) {
      return jsonResponse({
        claimed: false,
        device_id: deviceId,
        poll_sec: 5,
        claim_url: `${origin}/claim?device_id=${encodeURIComponent(deviceId)}`,
      });
    }

    // 4. Already paired device with missing or invalid secret
    return errorResponse("Unauthorized", 401, { "WWW-Authenticate": "Bearer" });
  }

  if (path === "/api/ingest" && method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }

    const claimedId = sanitizeDeviceId(body.device_id || request.headers.get("X-Device-ID"));
    const auth = await authenticateDeviceToken(env.DB, request, claimedId);
    if (!auth.ok || !auth.device || auth.device.parent_device_id) {
      return errorResponse("Unauthorized", 401, { "WWW-Authenticate": "Bearer" });
    }

    const lux =
      body.lux !== undefined && body.lux !== null
        ? clampNum(body.lux, 0, 65535, 0)
        : null;
    const batteryMv =
      body.battery_mv !== undefined && body.battery_mv !== null
        ? clampInt(body.battery_mv, 1500, 4500, 3000)
        : null;
    const rssi =
      body.rssi !== undefined && body.rssi !== null
        ? clampInt(body.rssi, -120, 0, -65)
        : null;
    const luxCompByFw = Boolean(body.lux_compensated_by_fw);
    const wakeReason = body.wake_reason ? String(body.wake_reason) : null;
    const fwVersion = body.firmware_version ? String(body.firmware_version) : null;
    const bodyTs = body.ts !== undefined && body.ts !== null ? Number(body.ts) : null;
    const nowSec = Math.floor(Date.now() / 1000);

    // Multi-probe cluster payload: probes: [{ channel: 1..8, moisture_raw: 0..4095 }]
    if (body.probes !== undefined) {
      if (!Array.isArray(body.probes) || body.probes.length < 1 || body.probes.length > 8) {
        return errorResponse("probes must be an array of 1 to 8 probe readings", 400);
      }
      const seenChannels = new Set<number>();
      const parsedProbes: Array<{ channel: number; moisture_raw: number }> = [];
      for (const item of body.probes) {
        if (!item || typeof item !== "object") {
          return errorResponse("Each probe entry must be an object with channel and moisture_raw", 400);
        }
        const entry = item as Record<string, unknown>;
        const channel = Number(entry.channel);
        const moistureRaw = Number(entry.moisture_raw);
        if (!Number.isInteger(channel) || channel < 1 || channel > 8) {
          return errorResponse("Probe channel must be an integer between 1 and 8", 400);
        }
        if (seenChannels.has(channel)) {
          return errorResponse(`Duplicate probe channel ${channel}`, 400);
        }
        if (!Number.isFinite(moistureRaw) || moistureRaw < 0 || moistureRaw > 4095) {
          return errorResponse("Each probe moisture_raw must be a finite number between 0 and 4095", 400);
        }
        seenChannels.add(channel);
        parsedProbes.push({ channel, moisture_raw: moistureRaw });
      }

      const results: Array<{
        channel: number;
        device_id: string;
        moisture_pct: number;
        auto_created: boolean;
      }> = [];
      let lastServerTs = nowSec;
      let lastLuxComp: number | null = null;
      let lastBatteryPct: number | null = null;
      let ch1MoisturePct: number | null = null;

      const maxChannel = Math.max(...parsedProbes.map((p) => p.channel));
      let parentDev = auth.device;
      if (maxChannel >= 2) {
        await upgradeDeviceToCluster(env.DB, auth.device.device_id, Math.max(4, maxChannel));
        parentDev = (await getDeviceById(env.DB, auth.device.device_id)) || auth.device;
      }

      for (const probe of parsedProbes) {
        let targetDev = parentDev;
        let autoCreated = false;
        if (probe.channel >= 2) {
          const sat = await ensureSatelliteProbe(env.DB, parentDev, probe.channel);
          targetDev = sat.device;
          autoCreated = sat.created;
        }
        const recorded = await recordTelemetryReading(
          env.DB,
          targetDev,
          {
            moisture_raw: probe.moisture_raw,
            lux,
            lux_compensated_by_fw: luxCompByFw,
            battery_mv: batteryMv,
            rssi,
            wake_reason: wakeReason,
            firmware_version: fwVersion,
            ts: bodyTs,
          },
          nowSec
        );
        const updatedTarget = await getDeviceById(env.DB, targetDev.device_id);
        if (updatedTarget) {
          await evaluateDeviceAlerts(env.DB, updatedTarget, nowSec);
        }
        lastServerTs = recorded.ts;
        lastLuxComp = recorded.lux_compensated;
        lastBatteryPct = recorded.battery_pct;
        if (probe.channel === 1) ch1MoisturePct = recorded.moisture_pct;
        results.push({
          channel: probe.channel,
          device_id: targetDev.device_id,
          moisture_pct: recorded.moisture_pct,
          auto_created: autoCreated,
        });
      }

      return jsonResponse({
        ok: true,
        server_ts: lastServerTs,
        moisture_pct: ch1MoisturePct ?? results[0].moisture_pct,
        lux_compensated: lastLuxComp,
        battery_pct: lastBatteryPct,
        sleep_interval_sec: auth.device.sleep_interval_sec,
        firmware_version: env.LATEST_FW_VERSION || null,
        firmware_url: env.LATEST_FW_URL || null,
        results,
      });
    }

    // Standard single-probe payload
    const moistureRaw = Number(body.moisture_raw);
    if (!Number.isFinite(moistureRaw) || moistureRaw < 0 || moistureRaw > 4095) {
      return errorResponse("moisture_raw must be a finite number between 0 and 4095", 400);
    }

    const recorded = await recordTelemetryReading(
      env.DB,
      auth.device,
      {
        moisture_raw: moistureRaw,
        lux,
        lux_compensated_by_fw: luxCompByFw,
        battery_mv: batteryMv,
        rssi,
        wake_reason: wakeReason,
        firmware_version: fwVersion,
        ts: bodyTs,
      },
      nowSec
    );

    const updatedDev = await getDeviceById(env.DB, auth.device.device_id);
    if (updatedDev) {
      await evaluateDeviceAlerts(env.DB, updatedDev, nowSec);
    }

    return jsonResponse({
      ok: true,
      server_ts: recorded.ts,
      moisture_pct: recorded.moisture_pct,
      lux_compensated: recorded.lux_compensated,
      battery_pct: recorded.battery_pct,
      sleep_interval_sec: auth.device.sleep_interval_sec,
      firmware_version: env.LATEST_FW_VERSION || null,
      firmware_url: env.LATEST_FW_URL || null,
    });
  }

  return null;
}
