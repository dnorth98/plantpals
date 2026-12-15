export type LightProfile = "low" | "indirect" | "bright_indirect" | "bright_direct";
export type HardwareType = "standalone" | "cluster" | "child";
export type MemberRole = "owner" | "admin" | "member";
export type AlertType = "low_moisture" | "low_battery" | "device_offline";
export type AlertSeverity = "info" | "warning" | "critical";
export type AlertStatus = "active" | "acknowledged" | "resolved";

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  PHOTOS?: R2Bucket;
  AI?: {
    run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
  };
  COOKIE_SECRET?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_REPLY_TO?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  APP_URL?: string;
  VAPID_PUBLIC_KEY?: string;
  LATEST_FW_VERSION?: string;
  LATEST_FW_URL?: string;
  SITE_ADMIN_EMAILS?: string;
  REQUIRE_EMAIL_VERIFICATION?: string;
}

export interface SessionContext {
  user_id: string;
  email: string;
  display_name: string;
  tenant_id: string;
  tenant_name: string;
  role: MemberRole;
  token_version: number;
  email_alerts_enabled: boolean;
}

export interface TenantRow {
  id: string;
  name: string;
  timezone: string;
  created_at: number;
  updated_at: number;
}

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  token_version: number;
  email_alerts_enabled: number;
  email_verified: number;
  created_at: number;
  updated_at: number;
  last_login_at: number | null;
}

export interface MembershipRow {
  tenant_id: string;
  user_id: string;
  role: MemberRole;
  joined_at: number;
  tenant_name?: string;
}

export interface InviteRow {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: "admin" | "member";
  token_hash: string;
  invited_by: string;
  created_at: number;
  expires_at: number;
}

export interface DeviceRow {
  device_id: string;
  tenant_id: string | null;
  parent_device_id: string | null;
  probe_channel: number;
  hardware_type: HardwareType;
  max_probes: number;
  token_hash: string | null;
  claim_code_hash: string | null;
  claim_expires_at: number | null;
  claimed_at: number | null;
  plant_name: string;
  room: string;
  species: string;
  notes: string;
  photo_key: string | null;
  photo_data_url: string | null;
  is_demo: number;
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
  fw_version: string | null;
  last_seen: number | null;
  last_moisture_raw: number | null;
  last_moisture_pct: number | null;
  last_lux: number | null;
  last_battery_mv: number | null;
  last_battery_pct: number | null;
  last_rssi: number | null;
  last_wake_reason: string | null;
  created_at: number;
  updated_at: number;
}

export interface TelemetryRow {
  id: number;
  tenant_id: string;
  device_id: string;
  ts: number;
  moisture_raw: number;
  moisture_pct: number;
  lux_raw: number | null;
  lux_compensated: number | null;
  battery_mv: number | null;
  battery_pct: number | null;
  rssi: number | null;
  wake_reason: string | null;
  fw_version: string | null;
}

export interface AlertRow {
  id: string;
  tenant_id: string;
  device_id: string;
  alert_type: AlertType;
  severity: AlertSeverity;
  message: string;
  value_num: number | null;
  threshold_num: number | null;
  status: AlertStatus;
  notified_at: number | null;
  created_at: number;
  resolved_at: number | null;
  plant_name?: string;
}

export interface PlantCareSuggestion {
  species: string;
  common_name: string;
  moisture_alert_pct: number;
  moisture_ideal_min_pct: number;
  moisture_ideal_max_pct: number;
  light_profile: LightProfile;
  lux_min: number;
  lux_max: number;
  care_notes: string;
  confidence?: number;
}
