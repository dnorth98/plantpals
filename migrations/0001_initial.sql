-- PlantPals Initial D1 Schema (SQLite)

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Toronto',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 0,
  email_alerts_enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner', 'admin', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL,
  token_hash TEXT,
  claim_code_hash TEXT,
  claim_expires_at INTEGER,
  claimed_at INTEGER,

  plant_name TEXT NOT NULL DEFAULT 'My Plant',
  room TEXT NOT NULL DEFAULT '',
  species TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  photo_key TEXT,
  photo_data_url TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,

  dry_raw INTEGER NOT NULL DEFAULT 2600,
  wet_raw INTEGER NOT NULL DEFAULT 1200,
  diffuser_factor REAL NOT NULL DEFAULT 1.2,
  moisture_alert_pct INTEGER NOT NULL DEFAULT 30,
  moisture_ideal_min_pct INTEGER NOT NULL DEFAULT 35,
  moisture_ideal_max_pct INTEGER NOT NULL DEFAULT 70,
  light_profile TEXT NOT NULL DEFAULT 'indirect' CHECK(light_profile IN ('low', 'indirect', 'bright_indirect', 'bright_direct')),
  lux_min INTEGER NOT NULL DEFAULT 800,
  lux_max INTEGER NOT NULL DEFAULT 5000,
  battery_alert_pct INTEGER NOT NULL DEFAULT 20,
  sleep_interval_sec INTEGER NOT NULL DEFAULT 7200,

  fw_version TEXT,
  last_seen INTEGER,
  last_moisture_raw INTEGER,
  last_moisture_pct REAL,
  last_lux REAL,
  last_battery_mv INTEGER,
  last_battery_pct INTEGER,
  last_rssi INTEGER,
  last_wake_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  moisture_raw INTEGER NOT NULL,
  moisture_pct REAL NOT NULL,
  lux_raw REAL,
  lux_compensated REAL,
  battery_mv INTEGER,
  battery_pct INTEGER,
  rssi INTEGER,
  wake_reason TEXT,
  fw_version TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL CHECK(alert_type IN ('low_moisture', 'low_battery', 'device_offline')),
  severity TEXT NOT NULL CHECK(severity IN ('info', 'warning', 'critical')),
  message TEXT NOT NULL,
  value_num REAL,
  threshold_num REAL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'acknowledged', 'resolved')),
  notified_at INTEGER,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memberships_user ON tenant_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_invites_tenant_email ON invites(tenant_id, email);
CREATE INDEX IF NOT EXISTS idx_devices_tenant ON devices(tenant_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_tenant_dev_ts ON telemetry(tenant_id, device_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_tenant_status ON alerts(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_dev_type_status ON alerts(device_id, alert_type, status);
