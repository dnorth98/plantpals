import { describe, expect, it } from "vitest";
import { createTestEnv, runScheduled, TestClient } from "./helpers/d1-memory.js";

describe("Device Provisioning, Ingest Auth & Alert Cron", () => {
  it("issues a one-time device_secret on bootstrap, authenticates /api/ingest, and rejects invalid/revoked tokens", async () => {
    const { env } = await createTestEnv();
    const user = new TestClient(env);
    const deviceClient = new TestClient(env);

    await user.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email: "grower@example.com",
        password: "password123",
        household_name: "Grower Home",
      }),
    });

    // 1. Unclaimed device polls bootstrap
    const preBoot = await deviceClient.json<{ claimed: boolean }>("/api/device/bootstrap", {
      method: "POST",
      body: JSON.stringify({ device_id: "a4cf12fe8901", firmware_version: "1.0.0" }),
    });
    expect(preBoot.status).toBe(200);
    expect(preBoot.data.claimed).toBe(false);

    // 2. User claims device with a claim_code
    const claim = await user.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({
        device_id: "a4cf12fe8901",
        claim_code: "654321",
        plant_name: "Fiddle Leaf Fig",
        moisture_alert_pct: 35,
      }),
    });
    expect(claim.status).toBe(201);

    // 3. Wrong claim_code is rejected (403)
    const badCode = await deviceClient.json("/api/device/bootstrap", {
      method: "POST",
      body: JSON.stringify({ device_id: "a4cf12fe8901", claim_code: "000000" }),
    });
    expect(badCode.status).toBe(403);

    // 4. Correct claim_code issues one-time device_secret
    const boot = await deviceClient.json<{ claimed: boolean; device_secret: string; sleep_interval_sec: number }>(
      "/api/device/bootstrap",
      {
        method: "POST",
        body: JSON.stringify({ device_id: "a4cf12fe8901", claim_code: "654321", firmware_version: "1.0.0" }),
      }
    );
    expect(boot.status).toBe(200);
    expect(boot.data.claimed).toBe(true);
    expect(boot.data.device_secret).toMatch(/^[0-9a-f]{64}$/);

    // 5. Second bootstrap without Bearer secret is rejected (401)
    const replayBoot = await deviceClient.json("/api/device/bootstrap", {
      method: "POST",
      body: JSON.stringify({ device_id: "a4cf12fe8901", claim_code: "654321" }),
    });
    expect(replayBoot.status).toBe(401);

    // 6. Unauthenticated /api/ingest is rejected (401)
    const noAuth = await deviceClient.json("/api/ingest", {
      method: "POST",
      body: JSON.stringify({ device_id: "a4cf12fe8901", moisture_raw: 2300 }),
    });
    expect(noAuth.status).toBe(401);

    // 7. Wrong secret on /api/ingest is rejected (401)
    const badAuth = await deviceClient.json("/api/ingest", {
      method: "POST",
      headers: { Authorization: "Bearer a4cf12fe8901:wrongsecret" },
      body: JSON.stringify({ device_id: "a4cf12fe8901", moisture_raw: 2300 }),
    });
    expect(badAuth.status).toBe(401);

    // 8. Valid secret on /api/ingest succeeds and triggers low_moisture alert (2300 raw -> 21.4% < 35%)
    const ingest = await deviceClient.json<{ ok: boolean; moisture_pct: number; lux_compensated: number; battery_pct: number }>(
      "/api/ingest",
      {
        method: "POST",
        headers: { Authorization: `Bearer a4cf12fe8901:${boot.data.device_secret}` },
        body: JSON.stringify({
          device_id: "a4cf12fe8901",
          moisture_raw: 2300,
          lux: 1500,
          battery_mv: 2950,
          firmware_version: "1.0.0",
        }),
      }
    );
    expect(ingest.status).toBe(200);
    expect(ingest.data.ok).toBe(true);
    expect(ingest.data.moisture_pct).toBe(21.4);
    expect(ingest.data.lux_compensated).toBe(1800);

    // 9. Cron evaluation deduplicates existing alert
    await runScheduled(env);
    const alertsRes = await user.json<{ alerts: Array<{ alert_type: string; status: string }> }>("/api/alerts");
    expect(alertsRes.data.alerts.filter((a) => a.alert_type === "low_moisture").length).toBe(1);

    // 10. Watering reading resolves the low_moisture alert
    await deviceClient.json("/api/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer a4cf12fe8901:${boot.data.device_secret}` },
      body: JSON.stringify({ device_id: "a4cf12fe8901", moisture_raw: 1400 }),
    });
    const activeAfterWater = await user.json<{ alerts: unknown[] }>("/api/alerts?status=active");
    expect(activeAfterWater.data.alerts.length).toBe(0);

    // 11. Unclaiming revokes the device token immediately
    await user.json("/api/devices/a4cf12fe8901/unclaim", { method: "POST" });
    const afterUnclaim = await deviceClient.json("/api/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer a4cf12fe8901:${boot.data.device_secret}` },
      body: JSON.stringify({ device_id: "a4cf12fe8901", moisture_raw: 1800 }),
    });
    expect(afterUnclaim.status).toBe(401);
  });

  it("supports multi-probe cluster ingest, auto-discovery, independent calibration/alerts, and tenant isolation", async () => {
    const { env } = await createTestEnv();
    const userA = new TestClient(env);
    const userB = new TestClient(env);
    const deviceClient = new TestClient(env);

    await userA.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email: "a@example.com", password: "password123", household_name: "Home A" }),
    });
    await userB.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email: "b@example.com", password: "password123", household_name: "Home B" }),
    });

    await userA.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({
        device_id: "c10022334455",
        claim_code: "112233",
        plant_name: "Center Monstera",
        room: "Sunroom",
      }),
    });

    const boot = await deviceClient.json<{ device_secret: string }>("/api/device/bootstrap", {
      method: "POST",
      body: JSON.stringify({ device_id: "c10022334455", claim_code: "112233" }),
    });

    // Post 3 probes in one request: ch1=healthy, ch2=thirsty (2350 -> 17.9%), ch3=wet
    const multi = await deviceClient.json<{
      ok: boolean;
      results: Array<{ channel: number; device_id: string; moisture_pct: number; auto_created: boolean }>;
    }>("/api/ingest", {
      method: "POST",
      headers: { Authorization: `Bearer c10022334455:${boot.data.device_secret}` },
      body: JSON.stringify({
        device_id: "c10022334455",
        lux: 2000,
        battery_mv: 3000,
        probes: [
          { channel: 1, moisture_raw: 1800 },
          { channel: 2, moisture_raw: 2350 },
          { channel: 3, moisture_raw: 1450 },
        ],
      }),
    });
    expect(multi.status).toBe(200);
    expect(multi.data.results).toHaveLength(3);
    expect(multi.data.results[1]).toMatchObject({
      channel: 2,
      device_id: "c10022334455-p2",
      auto_created: true,
    });

    // Only p2 should have a low_moisture alert
    const alerts = await userA.json<{ alerts: Array<{ device_id: string; alert_type: string }> }>("/api/alerts");
    expect(alerts.data.alerts).toHaveLength(1);
    expect(alerts.data.alerts[0].device_id).toBe("c10022334455-p2");

    // Independent calibration on -p2 does not affect parent
    await userA.json("/api/devices/c10022334455-p2/calibrate", {
      method: "POST",
      body: JSON.stringify({ dry_raw: 2800, wet_raw: 1200 }),
    });
    const p2Detail = await userA.json<{ device: { dry_raw: number } }>("/api/devices/c10022334455-p2");
    const parentDetail = await userA.json<{ device: { dry_raw: number }; child_probes: unknown[] }>(
      "/api/devices/c10022334455"
    );
    expect(p2Detail.data.device.dry_raw).toBe(2800);
    expect(parentDetail.data.device.dry_raw).toBe(2600);
    expect(parentDetail.data.child_probes).toHaveLength(2);

    // Tenant B cannot access auto-created satellite probe
    expect((await userB.json("/api/devices/c10022334455-p2")).status).toBe(404);

    // Manual satellite probe creation via POST /api/devices/:id/probes
    const manualProbe = await userA.json<{ device: { device_id: string; plant_name: string } }>(
      "/api/devices/c10022334455/probes",
      {
        method: "POST",
        body: JSON.stringify({ channel: 4, plant_name: "Window Basil" }),
      }
    );
    expect(manualProbe.status).toBe(201);
    expect(manualProbe.data.device.device_id).toBe("c10022334455-p4");

    // Unclaiming parent pod cleanly unclaims all satellite probes
    await userA.json("/api/devices/c10022334455/unclaim", { method: "POST" });
    const listAfter = await userA.json<{ devices: unknown[] }>("/api/devices");
    expect(listAfter.data.devices).toHaveLength(0);

    // Standalone sensor rejects manual child probe attachment (400)
    await userA.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({
        device_id: "d10022334455",
        plant_name: "Solo Fern",
        hardware_type: "standalone",
      }),
    });
    const standaloneFail = await userA.json("/api/devices/d10022334455/probes", {
      method: "POST",
      body: JSON.stringify({ channel: 2, plant_name: "Invalid Child" }),
    });
    expect(standaloneFail.status).toBe(400);
  });
});
