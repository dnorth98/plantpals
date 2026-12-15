import { describe, expect, it } from "vitest";
import { createTestEnv, TestClient } from "./helpers/d1-memory.js";

describe("Household Email Invites & Role Binding", () => {
  it("creates, peeks, accepts an invite, and binds the new user to the invited tenant", async () => {
    const { env } = await createTestEnv();
    const owner = new TestClient(env);
    const invitee = new TestClient(env);

    await owner.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email: "owner@example.com",
        password: "password123",
        display_name: "Owner",
        household_name: "Greenhouse",
      }),
    });

    await owner.json("/api/devices/claim", {
      method: "POST",
      body: JSON.stringify({ device_id: "a1b2c3d4e5f6", plant_name: "Monstera" }),
    });

    const invRes = await owner.json<{ invite_url: string; invite: { id: string } }>("/api/household/invites", {
      method: "POST",
      body: JSON.stringify({ email: "partner@example.com", role: "member", display_name: "Partner" }),
    });
    expect(invRes.status).toBe(201);
    const token = new URL(invRes.data.invite_url).searchParams.get("token")!;
    expect(token).toBeTruthy();

    // Peek invite
    const peek = await invitee.json<{ household_name: string; role: string }>(
      `/api/invites/peek?token=${encodeURIComponent(token)}`
    );
    expect(peek.status).toBe(200);
    expect(peek.data.household_name).toBe("Greenhouse");
    expect(peek.data.role).toBe("member");

    // Accept invite
    const accept = await invitee.json<{ ok: boolean; role: string }>("/api/invites/accept", {
      method: "POST",
      body: JSON.stringify({ token, password: "partnerpassword123" }),
    });
    expect(accept.status).toBe(201);
    expect(accept.data.role).toBe("member");

    // Invitee can now see Greenhouse's plants
    const devs = await invitee.json<{ devices: Array<{ device_id: string }> }>("/api/devices");
    expect(devs.status).toBe(200);
    expect(devs.data.devices.map((d) => d.device_id)).toContain("a1b2c3d4e5f6");

    // Member cannot create or revoke invites (403)
    const forbidden = await invitee.json("/api/household/invites", {
      method: "POST",
      body: JSON.stringify({ email: "other@example.com", role: "member" }),
    });
    expect(forbidden.status).toBe(403);

    // Reusing the same invite token fails
    const reuse = await invitee.json("/api/invites/accept", {
      method: "POST",
      body: JSON.stringify({ token, password: "partnerpassword123" }),
    });
    expect(reuse.status).toBe(404);
  });

  it("allows revoking a pending invite", async () => {
    const { env } = await createTestEnv();
    const owner = new TestClient(env);
    await owner.json("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email: "o2@example.com", password: "password123", household_name: "H2" }),
    });
    const invRes = await owner.json<{ invite_url: string; invite: { id: string } }>("/api/household/invites", {
      method: "POST",
      body: JSON.stringify({ email: "guest@example.com", role: "member" }),
    });
    const token = new URL(invRes.data.invite_url).searchParams.get("token")!;

    const rev = await owner.json(`/api/household/invites/${invRes.data.invite.id}`, { method: "DELETE" });
    expect(rev.status).toBe(200);

    const guest = new TestClient(env);
    const peek = await guest.json(`/api/invites/peek?token=${encodeURIComponent(token)}`);
    expect(peek.status).toBe(404);
  });
});
