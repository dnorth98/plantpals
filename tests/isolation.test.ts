import { describe, expect, it } from "vitest";
import { createTestEnv, TestClient } from "./helpers/d1-memory.js";

describe("Multi-Tenant Data Isolation", () => {
  it("prevents User A from viewing, modifying, calibrating, or claiming Tenant B's devices", async () => {
    const { env } = await createTestEnv();
    const userA = new TestClient(env);
    const userB = new TestClient(env);

    // Sign up User A (Tenant A) and User B (Tenant B)
    expect(
      (
        await userA.json("/api/auth/signup", {
          method: "POST",
          body: JSON.stringify({
            email: "alice@example.com",
            password: "password123",
            display_name: "Alice",
            household_name: "Alice Home",
          }),
        })
      ).status
    ).toBe(201);

    expect(
      (
        await userB.json("/api/auth/signup", {
          method: "POST",
          body: JSON.stringify({
            email: "bob@example.com",
            password: "password123",
            display_name: "Bob",
            household_name: "Bob Home",
          }),
        })
      ).status
    ).toBe(201);

    // User B claims device "b0b123456789" and simulates telemetry
    const claimB = await userB.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({ device_id: "b0b123456789", plant_name: "Bob's Fern" }),
    });
    expect(claimB.status).toBe(201);

    await userB.json("/api/devices/b0b123456789/simulate", {
      method: "POST",
      body: JSON.stringify({ scenario: "thirsty" }),
    });

    // User A lists devices -> must NOT see Bob's device
    const listA = await userA.json<{ devices: Array<{ device_id: string }> }>("/api/devices");
    expect(listA.status).toBe(200);
    expect(listA.data.devices.length).toBe(0);

    // User A attempts to read, patch, calibrate, read telemetry, unclaim, or delete Bob's device -> 404
    expect((await userA.json("/api/devices/b0b123456789")).status).toBe(404);
    expect(
      (
        await userA.json("/api/devices/b0b123456789", {
          method: "PATCH",
          body: JSON.stringify({ plant_name: "Hacked" }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await userA.json("/api/devices/b0b123456789/calibrate", {
          method: "POST",
          body: JSON.stringify({ dry_raw: 3000 }),
        })
      ).status
    ).toBe(404);
    expect((await userA.json("/api/devices/b0b123456789/telemetry")).status).toBe(404);
    expect((await userA.json("/api/devices/b0b123456789/unclaim", { method: "POST" })).status).toBe(404);
    expect((await userA.json("/api/devices/b0b123456789", { method: "DELETE" })).status).toBe(404);

    // User A cannot claim Bob's already-claimed device -> 409 Conflict
    const hijack = await userA.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({ device_id: "b0b123456789", plant_name: "Stolen" }),
    });
    expect(hijack.status).toBe(409);

    // User A cannot see Bob's alerts
    const alertsA = await userA.json<{ alerts: unknown[] }>("/api/alerts?status=all");
    expect(alertsA.status).toBe(200);
    expect(alertsA.data.alerts.length).toBe(0);
  });
});
