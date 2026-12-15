import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEnv, TestClient } from "./helpers/d1-memory.js";

describe("Email Verification on Signup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requires email verification when RESEND_API_KEY is configured and blocks unverified login", async () => {
    const { env } = await createTestEnv();
    env.RESEND_API_KEY = "re_test_key";

    const sentEmails: Array<{ to: string[]; subject: string; text: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.body) {
          sentEmails.push(JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string });
        }
        return new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
      })
    );

    const client = new TestClient(env);

    // 1. Signup sends verification email and does NOT issue a session cookie
    const signup = await client.json<{ ok: boolean; verification_required: boolean; email_sent: boolean }>(
      "/api/auth/signup",
      {
        method: "POST",
        body: JSON.stringify({
          email: "newuser@example.com",
          password: "password123",
          display_name: "New User",
          household_name: "Verified Home",
        }),
      }
    );
    expect(signup.status).toBe(201);
    expect(signup.data.verification_required).toBe(true);
    expect(signup.data.email_sent).toBe(true);
    expect(client.cookie).toBe("");
    expect(sentEmails).toHaveLength(1);

    const match = sentEmails[0].text.match(/\/verify\?token=([^\s]+)/);
    expect(match).toBeTruthy();
    const token1 = decodeURIComponent(match![1]);

    // 2. Unverified user cannot log in (403) or access /api/devices (401)
    const loginBefore = await client.json<{ code: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "newuser@example.com", password: "password123" }),
    });
    expect(loginBefore.status).toBe(403);
    expect(loginBefore.data.code).toBe("email_unverified");
    expect((await client.json("/api/devices")).status).toBe(401);

    // 3. Invalid token fails (400)
    expect(
      (
        await client.json("/api/auth/verify-email", {
          method: "POST",
          body: JSON.stringify({ token: "bad-token" }),
        })
      ).status
    ).toBe(400);

    // 4. Resend verification issues a fresh token
    const resend = await client.json("/api/auth/resend-verification", {
      method: "POST",
      body: JSON.stringify({ email: "newuser@example.com" }),
    });
    expect(resend.status).toBe(200);
    expect(sentEmails).toHaveLength(2);
    const token2 = decodeURIComponent(sentEmails[1].text.match(/\/verify\?token=([^\s]+)/)![1]);

    // Old token was invalidated by resend
    expect(
      (
        await client.json("/api/auth/verify-email", {
          method: "POST",
          body: JSON.stringify({ token: token1 }),
        })
      ).status
    ).toBe(400);

    // 5. Valid token verifies account, issues session cookie, and grants access
    const verify = await client.json<{ ok: boolean; verified: boolean }>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token: token2 }),
    });
    expect(verify.status).toBe(200);
    expect(verify.data.verified).toBe(true);
    expect(client.cookie).toContain("plantpals_session=");
    expect((await client.json("/api/devices")).status).toBe(200);

    // 6. Token cannot be reused
    expect(
      (
        await client.json("/api/auth/verify-email", {
          method: "POST",
          body: JSON.stringify({ token: token2 }),
        })
      ).status
    ).toBe(400);
  });
});
