import type { AlertRow, Env } from "../types.js";

const RESEND_API_URL = "https://api.resend.com/emails";

export function isEmailConfigured(env: Env): boolean {
  return Boolean(String(env.RESEND_API_KEY || "").trim());
}

export function getEmailFrom(env: Env): string {
  return String(env.EMAIL_FROM || "").trim() || "PlantPals <noreply@plantpals.fromthenorth.ca>";
}

function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function originFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "https://plantpals.fromthenorth.ca";
  }
}

function wrapCardHtml(title: string, preheader: string, logoUrl: string, bodyHtml: string): string {
  const safePreheader = escapeHtml(preheader);
  const safeLogo = escapeHtml(logoUrl);
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f5f7f4;color:#1e293b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreheader}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border:1px solid #dce5dc;border-radius:16px;overflow:hidden;">
          <tr><td style="height:4px;background:#16a34a;font-size:0;line-height:0;">&nbsp;</td></tr>
          <tr>
            <td style="padding:20px 24px 14px;border-bottom:1px solid #eef2ee;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:12px;">
                    <img src="${safeLogo}" alt="PlantPals" width="40" height="40" style="display:block;border-radius:10px;border:0;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <div style="font-size:15px;font-weight:800;letter-spacing:0.06em;color:#14532d;">PLANTPALS</div>
                    <div style="font-size:12px;color:#64748b;margin-top:2px;">Smart Soil Moisture &amp; Light Monitor</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 24px 24px;">
              <h1 style="margin:0 0 14px;font-size:20px;font-weight:700;color:#0f172a;">${escapeHtml(title)}</h1>
              ${bodyHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendEmail(
  env: Env,
  toEmail: string,
  subject: string,
  htmlBody: string,
  textBody: string
): Promise<{ sent: boolean; error: string }> {
  const apiKey = String(env.RESEND_API_KEY || "").trim();
  if (!apiKey) {
    return { sent: false, error: "RESEND_API_KEY not configured" };
  }
  const payload: Record<string, unknown> = {
    from: getEmailFrom(env),
    to: [toEmail],
    subject,
    html: htmlBody,
    text: textBody,
  };
  const replyTo = String(env.EMAIL_REPLY_TO || "").trim();
  if (replyTo) {
    payload.reply_to = replyTo;
  }
  try {
    const resp = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      return { sent: true, error: "" };
    }
    const text = await resp.text();
    return { sent: false, error: `HTTP ${resp.status}: ${text.slice(0, 160)}` };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendInviteEmail(
  env: Env,
  opts: {
    toEmail: string;
    inviteUrl: string;
    inviterName: string;
    householdName: string;
    displayName?: string;
  }
): Promise<{ sent: boolean; error: string }> {
  const greeting = opts.displayName?.trim() ? `Hi ${escapeHtml(opts.displayName.trim())},` : "Hi there,";
  const safeInviter = escapeHtml(opts.inviterName || "A household member");
  const safeHouse = escapeHtml(opts.householdName || "PlantPals Household");
  const safeUrl = escapeHtml(opts.inviteUrl);
  const logoUrl = `${originFromUrl(opts.inviteUrl)}/icons/icon-192.png`;
  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:15px;color:#334155;line-height:1.55;">${greeting}</p>
    <p style="margin:0 0 20px;font-size:15px;color:#334155;line-height:1.55;">
      <strong>${safeInviter}</strong> invited you to join <strong>${safeHouse}</strong> on <strong>PlantPals</strong> to monitor soil moisture, ambient light, and watering alerts together.
    </p>
    <p style="margin:0 0 22px;">
      <a href="${safeUrl}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:12px 22px;border-radius:10px;">
        Accept Household Invite
      </a>
    </p>
    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.5;">
      This invite link expires in 7 days. If the button doesn't work, copy and paste:<br/>
      <a href="${safeUrl}" style="color:#15803d;word-break:break-all;">${safeUrl}</a>
    </p>`;
  const textBody =
    `${opts.inviterName || "Someone"} invited you to join ${opts.householdName || "a PlantPals household"}.\n\n` +
    `Accept your invite (expires in 7 days):\n${opts.inviteUrl}\n`;
  return sendEmail(
    env,
    opts.toEmail,
    `${opts.inviterName || "Someone"} invited you to ${opts.householdName || "PlantPals"}`,
    wrapCardHtml("You're invited to PlantPals", "Join your household's plant sensors and alerts.", logoUrl, bodyHtml),
    textBody
  );
}

export async function sendVerificationEmail(
  env: Env,
  opts: { toEmail: string; verifyUrl: string; displayName?: string }
): Promise<{ sent: boolean; error: string }> {
  const greeting = opts.displayName?.trim() ? `Hi ${escapeHtml(opts.displayName.trim())},` : "Hi there,";
  const safeUrl = escapeHtml(opts.verifyUrl);
  const logoUrl = `${originFromUrl(opts.verifyUrl)}/icons/icon-192.png`;
  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:15px;color:#334155;line-height:1.55;">${greeting}</p>
    <p style="margin:0 0 20px;font-size:15px;color:#334155;line-height:1.55;">
      Thanks for signing up for <strong>PlantPals</strong>! Please verify your email address to activate your household account.
    </p>
    <p style="margin:0 0 22px;">
      <a href="${safeUrl}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:12px 22px;border-radius:10px;">
        Verify Email Address
      </a>
    </p>
    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.5;">
      This verification link expires in 24 hours. If you didn't create this account, you can safely ignore this email.<br/>
      <a href="${safeUrl}" style="color:#15803d;word-break:break-all;">${safeUrl}</a>
    </p>`;
  const textBody =
    `Verify your PlantPals email address (expires in 24 hours):\n${opts.verifyUrl}\n\n` +
    `If you didn't create this account, you can safely ignore this email.\n`;
  return sendEmail(
    env,
    opts.toEmail,
    "Verify your PlantPals email address",
    wrapCardHtml("Verify your email", "Confirm your email address to start monitoring your plants.", logoUrl, bodyHtml),
    textBody
  );
}

export async function sendPasswordResetEmail(
  env: Env,
  opts: { toEmail: string; resetUrl: string; accountLabel: string }
): Promise<{ sent: boolean; error: string }> {
  const safeAcct = escapeHtml(opts.accountLabel || opts.toEmail);
  const safeUrl = escapeHtml(opts.resetUrl);
  const logoUrl = `${originFromUrl(opts.resetUrl)}/icons/icon-192.png`;
  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:15px;color:#334155;line-height:1.55;">
      We received a request to reset the password for <strong>${safeAcct}</strong> on PlantPals.
    </p>
    <p style="margin:0 0 22px;">
      <a href="${safeUrl}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:12px 22px;border-radius:10px;">
        Reset Password
      </a>
    </p>
    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.5;">
      This link expires in 15 minutes. If you didn't request this, you can safely ignore this email.<br/>
      <a href="${safeUrl}" style="color:#15803d;word-break:break-all;">${safeUrl}</a>
    </p>`;
  const textBody =
    `Reset your PlantPals password (expires in 15 minutes):\n${opts.resetUrl}\n\n` +
    `If you didn't request this, you can safely ignore this email.\n`;
  return sendEmail(
    env,
    opts.toEmail,
    "Reset your PlantPals password",
    wrapCardHtml("Password Reset", "Use this link to set a new PlantPals password.", logoUrl, bodyHtml),
    textBody
  );
}

export async function sendAlertEmail(
  env: Env,
  opts: { toEmail: string; householdName: string; alerts: AlertRow[]; appUrl: string }
): Promise<{ sent: boolean; error: string }> {
  if (!opts.alerts.length) return { sent: false, error: "No alerts" };
  const logoUrl = `${originFromUrl(opts.appUrl)}/icons/icon-192.png`;
  const listItems = opts.alerts
    .map(
      (a) =>
        `<li style="margin:0 0 8px;font-size:14px;color:#334155;"><strong>${escapeHtml(
          a.plant_name || a.device_id
        )}:</strong> ${escapeHtml(a.message)}</li>`
    )
    .join("");
  const bodyHtml = `
    <p style="margin:0 0 14px;font-size:15px;color:#334155;line-height:1.55;">
      Heads up from <strong>${escapeHtml(opts.householdName)}</strong>:
    </p>
    <ul style="margin:0 0 20px;padding-left:20px;">${listItems}</ul>
    <p style="margin:0;">
      <a href="${escapeHtml(opts.appUrl)}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:10px 18px;border-radius:10px;">
        Open PlantPals Dashboard
      </a>
    </p>`;
  const textBody =
    `PlantPals alerts for ${opts.householdName}:\n` +
    opts.alerts.map((a) => `- ${a.plant_name || a.device_id}: ${a.message}`).join("\n") +
    `\n\nOpen dashboard: ${opts.appUrl}\n`;
  return sendEmail(
    env,
    opts.toEmail,
    `PlantPals Alert (${opts.alerts.length}) — ${opts.householdName}`,
    wrapCardHtml("Plant Care Alert", "One or more of your plants need attention.", logoUrl, bodyHtml),
    textBody
  );
}
