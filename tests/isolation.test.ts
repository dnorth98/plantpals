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

  it("restricts /api/admin/* strictly to emails in SITE_ADMIN_EMAILS", async () => {
    const { env } = await createTestEnv();
    const adminClient = new TestClient(env);
    const regularClient = new TestClient(env);

    await adminClient.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email: "admin@example.com",
        password: "password123",
        household_name: "Admin Home",
      }),
    });
    await regularClient.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email: "bob@example.com",
        password: "password123",
        household_name: "Bob Home",
      }),
    });
    await regularClient.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({ device_id: "b0b123456789", plant_name: "Bob Fern" }),
    });

    // Unset SITE_ADMIN_EMAILS -> everyone gets 403
    expect((await adminClient.json("/api/admin/overview")).status).toBe(403);

    // Configure SITE_ADMIN_EMAILS
    env.SITE_ADMIN_EMAILS = "admin@example.com";

    // Regular user still gets 403
    expect((await regularClient.json("/api/admin/overview")).status).toBe(403);
    expect((await regularClient.json("/api/admin/devices/b0b123456789", { method: "DELETE" })).status).toBe(403);

    // Site admin gets 200 and sees all households & devices
    const overview = await adminClient.json<{
      totals: { households: number; plantpals: number };
      devices: Array<{ device_id: string }>;
    }>("/api/admin/overview");
    expect(overview.status).toBe(200);
    expect(overview.data.totals.households).toBe(2);
    expect(overview.data.devices.map((d) => d.device_id)).toContain("b0b123456789");
  });
});
