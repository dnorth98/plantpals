#!/usr/bin/env node
/**
 * PlantPals Device Simulator (for Round 1 end-to-end testing without ESP32 hardware)
 * Usage:
 *   node scripts/simulate-device.mjs --url http://localhost:8787 --device-id a4cf12fe8901 --claim-code 123456
 */

const args = process.argv.slice(2);
function getArg(name, fallback = "") {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const baseUrl = getArg("url", "http://localhost:8787").replace(/\/+$/, "");
const deviceId = getArg("device-id", "a4cf12fe8901");
const claimCode = getArg("claim-code", "");
const fwVersion = getArg("fw", "sim-1.0.0");
const probeCount = Math.max(1, Math.min(8, Number.parseInt(getArg("probes", "1"), 10) || 1));

async function main() {
  console.log(`[1/2] Bootstrapping device ${deviceId} against ${baseUrl}...`);
  const bootRes = await fetch(`${baseUrl}/api/device/bootstrap`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
    body: JSON.stringify({
      device_id: deviceId,
      claim_code: claimCode || undefined,
      firmware_version: fwVersion,
    }),
  });
  const boot = await bootRes.json();
  if (!bootRes.ok || !boot.claimed || !boot.device_secret) {
    console.error("Bootstrap did not issue a device_secret:", bootRes.status, boot);
    process.exit(1);
  }
  console.log("Bootstrap succeeded! Received per-device secret.");

  console.log(`[2/2] Posting simulated telemetry (${probeCount} probe${probeCount === 1 ? "" : "s"}) to /api/ingest...`);
  const payload = {
    device_id: deviceId,
    lux: 2400,
    battery_mv: 3020,
    rssi: -54,
    wake_reason: "timer",
    firmware_version: fwVersion,
  };
  if (probeCount > 1) {
    payload.probes = Array.from({ length: probeCount }, (_, idx) => ({
      channel: idx + 1,
      moisture_raw: 1800 + idx * 140,
    }));
  } else {
    payload.moisture_raw = 1850;
  }

  const ingestRes = await fetch(`${baseUrl}/api/ingest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${deviceId}:${boot.device_secret}`,
      "X-Device-ID": deviceId,
    },
    body: JSON.stringify(payload),
  });
  const ingest = await ingestRes.json();
  console.log("Ingest response:", ingestRes.status, ingest);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
