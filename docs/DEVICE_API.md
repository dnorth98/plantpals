# PlantPals Device-to-Cloud API Contract (Round 2 Firmware Spec)

This document defines the exact HTTP/JSON contract, provisioning handshake, authentication model, and sensor calibration math between the **Seeed Studio XIAO ESP32-C6** firmware and the PlantPals Cloudflare Worker at `https://plantpals.fromthenorth.ca`.

---

## 1. Hardware Target & Sensor Assumptions
- **MCU:** Seeed Studio XIAO ESP32-C6 (2.4 GHz Wi-Fi 6, deep sleep wake cycle every 2–4 hours, immediate wake on tactile button press).
- **Power:** 2× AAA Energizer Ultimate Lithium wired via Schottky diode to `3V3` (~3.0–3.2V nominal).
  - Firmware reports `battery_mv` (millivolts).
- **Soil Moisture:** Capacitive Soil Moisture Sensor v2.0 (`HW-390`, 0–3.0V analog output into ESP32-C6 ADC).
  - Firmware reports `moisture_raw` (`0–4095`). Server applies per-plant `dry_raw` / `wet_raw` calibration.
- **Ambient Light:** BH1750 (`GY-302` I2C digital lux sensor) behind a clear PETG diffuser window.
  - Firmware reports `lux` (`0–65535`). Server applies `diffuser_factor` (default `1.2x`) unless `lux_compensated_by_fw: true` is sent.

---

## 2. Device Identity & Captive Portal Provisioning
1. **Device ID:** Lowercase 12-char hex MAC address without colons (e.g., `a4cf12fe8901`). Must match `^[a-z0-9][a-z0-9_-]{3,39}$`.
2. **SoftAP Captive Portal (`PlantPal-XXXX`):**
   - Triggered on first boot (no Wi-Fi credentials in NVS) or **3-second tactile button hold**.
   - Collects 2.4 GHz Wi-Fi SSID + password and generates an ephemeral `claim_code` (e.g. 6-digit PIN or random hex) stored in NVS until claimed.
   - Redirects the user's phone to:
     ```
     https://plantpals.fromthenorth.ca/claim?device_id=<MAC>&claim_code=<CODE>&fw=<FW_VERSION>
     ```
3. **Claim Window:** When the user submits the `/claim` form in the web app, the backend binds `device_id` to the user's household (`tenant_id`) and opens a **15-minute one-time claim window** (`claim_expires_at`).

---

## 3. Bootstrap & Secret Issuance (`POST /api/device/bootstrap`)

After saving Wi-Fi credentials, the ESP32-C6 connects to Wi-Fi and calls `POST /api/device/bootstrap` (polling every `poll_sec` seconds until `claimed: true`).

### Request
- **URL:** `POST https://plantpals.fromthenorth.ca/api/device/bootstrap`
- **Headers:**
  - `Content-Type: application/json`
  - `X-Device-ID: <device_id>`
  - `Authorization: Bearer <device_id>:<device_secret>` *(omit during initial claim; include once paired)*
- **Body:**
```json
{
  "device_id": "a4cf12fe8901",
  "claim_code": "482910",
  "firmware_version": "1.0.0",
  "hardware_type": "cluster",
  "max_probes": 4
}
```

### Responses
1. **Unclaimed (`200 OK`):**
```json
{
  "claimed": false,
  "device_id": "a4cf12fe8901",
  "poll_sec": 5,
  "claim_url": "https://plantpals.fromthenorth.ca/claim?device_id=a4cf12fe8901"
}
```
2. **Newly Claimed — One-Time Secret Issued (`200 OK`):**
   - Returned **once** when `claim_expires_at > now` and `claim_code` matches.
   - Firmware **MUST** persist `device_secret` to NVS immediately.
```json
{
  "claimed": true,
  "device_id": "a4cf12fe8901",
  "device_secret": "64-hex-char-secret-store-in-nvs",
  "ingest_url": "https://plantpals.fromthenorth.ca/api/ingest",
  "sleep_interval_sec": 7200,
  "firmware_version": null,
  "firmware_url": null,
  "config": {
    "diffuser_factor": 1.2
  }
}
```
3. **Invalid `claim_code` (`403 Forbidden`)** or **Already Paired with Wrong/Missing Secret (`401 Unauthorized`)**.

---

## 4. Telemetry Ingestion (`POST /api/ingest`)

On every wake cycle (timer or button press), the ESP32-C6 posts sensor readings to `/api/ingest`.

### Request
- **URL:** `POST https://plantpals.fromthenorth.ca/api/ingest`
- **Headers:**
  - `Content-Type: application/json`
  - `Authorization: Bearer <device_id>:<device_secret>`
  - `X-Device-ID: <device_id>`
- **Body:**
```json
{
  "device_id": "a4cf12fe8901",
  "moisture_raw": 1850,
  "lux": 2400.5,
  "lux_compensated_by_fw": false,
  "battery_mv": 3020,
  "rssi": -54,
  "wake_reason": "timer",
  "firmware_version": "1.0.0"
}
```
- `moisture_raw` (required): integer `0–4095`.
- `lux` (optional): float `0–65535`.
- `battery_mv` (optional): integer `1500–4500`.
- `wake_reason` (optional): `"timer"` | `"button"` | `"boot"`.

### Response (`200 OK`)
```json
{
  "ok": true,
  "server_ts": 1765678900,
  "moisture_pct": 53.6,
  "lux_compensated": 2880.6,
  "battery_pct": 87,
  "sleep_interval_sec": 7200,
  "firmware_version": null,
  "firmware_url": null
}
```
- Firmware should update its deep-sleep duration to `sleep_interval_sec` and optionally check `firmware_version` / `firmware_url` for future OTA updates.

---

## 4b. Multi-Probe Cluster Mode (`PlantPal` + `Sprout`)

Every **PlantPal** pod is Sprout-ready, monitoring **1 built-in probe** (`channel: 1`) plus **up to 3 plug-in Sprout probes** (`channel: 2..4`, or up to `8`) on neighboring pots, sharing one MCU, one BH1750 light sensor, and one battery/USB power source.

- **Hardware notes:** Use an **ADS1115** 16-bit I2C ADC on the same `SDA`/`SCL` bus as the BH1750 to read up to 4 probes cleanly while reserving `A0` for 2× AAA battery voltage sensing. Switch shared probe `VCC` through a single P-MOSFET (e.g., `AO3401`) so all probes draw `0 µA` in deep sleep.
- **Auto-discovery:** When `POST /api/ingest` includes `channel >= 2` for the first time, the backend automatically creates a separate Sprout plant record `<device_id>-p<channel>` in the parent PlantPal's household and room, with independent dry/wet calibration and watering alerts.

### Request (`POST /api/ingest`)
```json
{
  "device_id": "a4cf12fe8901",
  "lux": 2400.5,
  "battery_mv": 3020,
  "rssi": -54,
  "wake_reason": "timer",
  "firmware_version": "1.0.0",
  "probes": [
    { "channel": 1, "moisture_raw": 1850 },
    { "channel": 2, "moisture_raw": 2290 },
    { "channel": 3, "moisture_raw": 1510 }
  ]
}
```

### Response (`200 OK`)
```json
{
  "ok": true,
  "server_ts": 1765678900,
  "moisture_pct": 53.6,
  "lux_compensated": 2880.6,
  "battery_pct": 87,
  "sleep_interval_sec": 7200,
  "firmware_version": null,
  "firmware_url": null,
  "results": [
    { "channel": 1, "device_id": "a4cf12fe8901", "moisture_pct": 53.6, "auto_created": false },
    { "channel": 2, "device_id": "a4cf12fe8901-p2", "moisture_pct": 22.1, "auto_created": true },
    { "channel": 3, "device_id": "a4cf12fe8901-p3", "moisture_pct": 77.9, "auto_created": true }
  ]
}
```

---

## 5. Calibration Math Reference
- **Soil Moisture (%):**
  ```
  moisture_pct = clamp(0, 100, ((dry_raw - moisture_raw) / (dry_raw - wet_raw)) * 100)
  ```
  Default `dry_raw = 2600`, `wet_raw = 1200`.
- **Ambient Light (lux):**
  ```
  lux_compensated = lux_compensated_by_fw ? lux : lux * diffuser_factor
  ```
  Default `diffuser_factor = 1.2`.
- **Battery (%) — 2× AAA Ultimate Lithium + Schottky Diode:**
  Piecewise linear interpolation over `(mV, %)`: `(2200, 0)`, `(2500, 10)`, `(2700, 25)`, `(2850, 55)`, `(3000, 85)`, `(3150, 100)`.
