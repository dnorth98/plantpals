import type { DeviceRow, LightProfile, PlantCareSuggestion } from "../types.js";

export const LIGHT_PROFILES: Record<
  LightProfile,
  { label: string; lux_min: number; lux_max: number; description: string }
> = {
  low: {
    label: "Low Light",
    lux_min: 100,
    lux_max: 1000,
    description: "Shaded corners, north-facing rooms, or 2–3m from windows",
  },
  indirect: {
    label: "Indirect Light",
    lux_min: 800,
    lux_max: 5000,
    description: "Filtered daylight, east-facing windows, or sheer curtains",
  },
  bright_indirect: {
    label: "Bright Indirect",
    lux_min: 2500,
    lux_max: 15000,
    description: "Near bright south/west windows without harsh midday sun",
  },
  bright_direct: {
    label: "Bright Direct",
    lux_min: 10000,
    lux_max: 50000,
    description: "Direct sunbeams for several hours daily",
  },
};

export const PLANT_PRESETS: PlantCareSuggestion[] = [
  {
    species: "Monstera deliciosa",
    common_name: "Monstera Deliciosa",
    moisture_alert_pct: 30,
    moisture_ideal_min_pct: 35,
    moisture_ideal_max_pct: 65,
    light_profile: "bright_indirect",
    lux_min: 2500,
    lux_max: 15000,
    care_notes: "Water when top 2 inches of soil feel dry. Thrives in bright indirect light and moderate humidity.",
  },
  {
    species: "Epipremnum aureum",
    common_name: "Golden Pothos",
    moisture_alert_pct: 25,
    moisture_ideal_min_pct: 30,
    moisture_ideal_max_pct: 60,
    light_profile: "indirect",
    lux_min: 800,
    lux_max: 5000,
    care_notes: "Tolerant of lower light; allow top half of soil to dry between waterings.",
  },
  {
    species: "Dracaena trifasciata",
    common_name: "Snake Plant",
    moisture_alert_pct: 15,
    moisture_ideal_min_pct: 15,
    moisture_ideal_max_pct: 40,
    light_profile: "low",
    lux_min: 200,
    lux_max: 4000,
    care_notes: "Drought-tolerant succulent. Let soil dry out almost completely before watering.",
  },
  {
    species: "Ficus lyrata",
    common_name: "Fiddle Leaf Fig",
    moisture_alert_pct: 35,
    moisture_ideal_min_pct: 40,
    moisture_ideal_max_pct: 65,
    light_profile: "bright_indirect",
    lux_min: 3500,
    lux_max: 18000,
    care_notes: "Consistent watering schedule and bright filtered light; avoid cold drafts.",
  },
  {
    species: "Spathiphyllum wallisii",
    common_name: "Peace Lily",
    moisture_alert_pct: 40,
    moisture_ideal_min_pct: 45,
    moisture_ideal_max_pct: 75,
    light_profile: "indirect",
    lux_min: 600,
    lux_max: 4000,
    care_notes: "Prefers evenly moist soil; leaves droop noticeably when thirsty.",
  },
  {
    species: "Zamioculcas zamiifolia",
    common_name: "ZZ Plant",
    moisture_alert_pct: 15,
    moisture_ideal_min_pct: 15,
    moisture_ideal_max_pct: 40,
    light_profile: "low",
    lux_min: 150,
    lux_max: 3500,
    care_notes: "Stores water in rhizomes; water sparingly every 2–3 weeks.",
  },
  {
    species: "Chlorophytum comosum",
    common_name: "Spider Plant",
    moisture_alert_pct: 30,
    moisture_ideal_min_pct: 35,
    moisture_ideal_max_pct: 65,
    light_profile: "indirect",
    lux_min: 1000,
    lux_max: 6000,
    care_notes: "Enjoys bright indirect light and slightly moist, well-draining soil.",
  },
  {
    species: "Nephrolepis exaltata",
    common_name: "Boston Fern",
    moisture_alert_pct: 45,
    moisture_ideal_min_pct: 50,
    moisture_ideal_max_pct: 80,
    light_profile: "indirect",
    lux_min: 800,
    lux_max: 4500,
    care_notes: "Keep soil consistently moist and provide higher humidity; avoid direct sun.",
  },
  {
    species: "Goeppertia makoyana",
    common_name: "Calathea / Prayer Plant",
    moisture_alert_pct: 40,
    moisture_ideal_min_pct: 45,
    moisture_ideal_max_pct: 75,
    light_profile: "indirect",
    lux_min: 800,
    lux_max: 4000,
    care_notes: "Use filtered water when possible; keep soil lightly moist and out of direct sun.",
  },
  {
    species: "Ficus elastica",
    common_name: "Rubber Plant",
    moisture_alert_pct: 30,
    moisture_ideal_min_pct: 35,
    moisture_ideal_max_pct: 60,
    light_profile: "bright_indirect",
    lux_min: 2500,
    lux_max: 15000,
    care_notes: "Wipe leaves periodically; water when top 2 inches dry out.",
  },
  {
    species: "Aloe vera",
    common_name: "Aloe Vera",
    moisture_alert_pct: 12,
    moisture_ideal_min_pct: 15,
    moisture_ideal_max_pct: 35,
    light_profile: "bright_direct",
    lux_min: 8000,
    lux_max: 35000,
    care_notes: "Needs bright light and gritty, fast-draining soil. Water deeply but infrequently.",
  },
  {
    species: "Echeveria elegans",
    common_name: "Echeveria Succulent",
    moisture_alert_pct: 10,
    moisture_ideal_min_pct: 12,
    moisture_ideal_max_pct: 35,
    light_profile: "bright_direct",
    lux_min: 10000,
    lux_max: 45000,
    care_notes: "Full sun or bright south window; soak and let dry completely between waterings.",
  },
  {
    species: "Ocimum basilicum",
    common_name: "Sweet Basil",
    moisture_alert_pct: 40,
    moisture_ideal_min_pct: 45,
    moisture_ideal_max_pct: 75,
    light_profile: "bright_direct",
    lux_min: 10000,
    lux_max: 45000,
    care_notes: "Needs 6+ hours of bright light and steady moisture; pinch flower buds.",
  },
  {
    species: "Philodendron hederaceum",
    common_name: "Heartleaf Philodendron",
    moisture_alert_pct: 28,
    moisture_ideal_min_pct: 32,
    moisture_ideal_max_pct: 62,
    light_profile: "indirect",
    lux_min: 800,
    lux_max: 5000,
    care_notes: "Easy-going trailing plant; water when top inch of soil is dry.",
  },
  {
    species: "Phalaenopsis",
    common_name: "Phalaenopsis Orchid",
    moisture_alert_pct: 25,
    moisture_ideal_min_pct: 30,
    moisture_ideal_max_pct: 60,
    light_profile: "bright_indirect",
    lux_min: 2000,
    lux_max: 10000,
    care_notes: "Bark medium dries quickly; soak weekly and drain thoroughly.",
  },
];

export function computeMoisturePct(raw: number, dryRaw: number, wetRaw: number): number {
  if (!Number.isFinite(raw) || !Number.isFinite(dryRaw) || !Number.isFinite(wetRaw)) return 0;
  if (dryRaw === wetRaw) return 0;
  const pct = ((dryRaw - raw) / (dryRaw - wetRaw)) * 100;
  const clamped = Math.max(0, Math.min(100, pct));
  return Math.round(clamped * 10) / 10;
}

export function computeCompensatedLux(
  rawLux: number | null | undefined,
  diffuserFactor = 1.2,
  alreadyCompensated = false
): number | null {
  if (rawLux === null || rawLux === undefined || !Number.isFinite(rawLux)) return null;
  const base = Math.max(0, rawLux);
  const factor = alreadyCompensated ? 1 : Number.isFinite(diffuserFactor) && diffuserFactor > 0 ? diffuserFactor : 1.2;
  return Math.round(base * factor * 10) / 10;
}

const LITHIUM_2X_AAA_CURVE: ReadonlyArray<[number, number]> = [
  [2200, 0],
  [2500, 10],
  [2700, 25],
  [2850, 55],
  [3000, 85],
  [3150, 100],
];

export function computeBatteryPct(batteryMv: number | null | undefined): number | null {
  if (batteryMv === null || batteryMv === undefined || !Number.isFinite(batteryMv)) return null;
  if (batteryMv <= LITHIUM_2X_AAA_CURVE[0][0]) return 0;
  const last = LITHIUM_2X_AAA_CURVE[LITHIUM_2X_AAA_CURVE.length - 1];
  if (batteryMv >= last[0]) return 100;
  for (let i = 0; i < LITHIUM_2X_AAA_CURVE.length - 1; i++) {
    const [v0, p0] = LITHIUM_2X_AAA_CURVE[i];
    const [v1, p1] = LITHIUM_2X_AAA_CURVE[i + 1];
    if (batteryMv >= v0 && batteryMv <= v1) {
      const ratio = (batteryMv - v0) / (v1 - v0);
      return Math.round(p0 + ratio * (p1 - p0));
    }
  }
  return 0;
}

export interface LuxEvaluation {
  status: "optimal" | "too_dark" | "too_bright" | "no_data";
  avg_daytime_lux: number | null;
  peak_lux: number | null;
}

export function evaluateLuxExposure(
  luxValues: Array<number | null | undefined>,
  luxMin: number,
  luxMax: number
): LuxEvaluation {
  const valid = luxValues.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  if (valid.length === 0) {
    return { status: "no_data", avg_daytime_lux: null, peak_lux: null };
  }
  const peak = Math.max(...valid);
  const daytime = valid.filter((v) => v >= 10);
  const sample = daytime.length > 0 ? daytime : valid;
  const avg = Math.round((sample.reduce((a, b) => a + b, 0) / sample.length) * 10) / 10;

  let status: LuxEvaluation["status"] = "optimal";
  if (avg < luxMin) status = "too_dark";
  else if (avg > luxMax) status = "too_bright";

  return {
    status,
    avg_daytime_lux: avg,
    peak_lux: Math.round(peak * 10) / 10,
  };
}

export interface DeviceHealth {
  online: boolean;
  paired: boolean;
  status: "ok" | "thirsty" | "low_battery" | "offline" | "unpaired";
  overdue_sec: number;
}

export function computeDeviceHealth(device: DeviceRow, nowSec: number): DeviceHealth {
  const paired = Boolean(device.token_hash || device.parent_device_id);
  if (!paired && !device.is_demo) {
    return { online: false, paired: false, status: "unpaired", overdue_sec: 0 };
  }
  const interval = Math.max(300, Number(device.sleep_interval_sec || 7200));
  const offlineThreshold = interval * 2 + 600;
  const lastSeen = device.last_seen ? Number(device.last_seen) : 0;
  const age = lastSeen > 0 ? Math.max(0, nowSec - lastSeen) : offlineThreshold + 1;
  const online = lastSeen > 0 && age <= offlineThreshold;
  const overdue_sec = Math.max(0, age - interval);

  if (!online) {
    return { online: false, paired: true, status: "offline", overdue_sec };
  }
  if (device.last_moisture_pct !== null && device.last_moisture_pct < device.moisture_alert_pct) {
    return { online: true, paired: true, status: "thirsty", overdue_sec };
  }
  if (device.last_battery_pct !== null && device.last_battery_pct < device.battery_alert_pct) {
    return { online: true, paired: true, status: "low_battery", overdue_sec };
  }
  return { online: true, paired: true, status: "ok", overdue_sec };
}
