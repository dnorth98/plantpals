import { describe, expect, it } from "vitest";
import {
  computeBatteryPct,
  computeCompensatedLux,
  computeMoisturePct,
  evaluateLuxExposure,
} from "../src/lib/calibration.js";

describe("HW-390 Moisture Calibration", () => {
  it("computes calibrated moisture % for standard polarity (dry > wet)", () => {
    expect(computeMoisturePct(2600, 2600, 1200)).toBe(0);
    expect(computeMoisturePct(1200, 2600, 1200)).toBe(100);
    expect(computeMoisturePct(1900, 2600, 1200)).toBe(50);
  });

  it("clamps out-of-range ADC values to 0..100", () => {
    expect(computeMoisturePct(3200, 2600, 1200)).toBe(0);
    expect(computeMoisturePct(800, 2600, 1200)).toBe(100);
  });

  it("handles inverted polarity and equal dry/wet guard", () => {
    expect(computeMoisturePct(1900, 1200, 2600)).toBe(50);
    expect(computeMoisturePct(1500, 1500, 1500)).toBe(0);
  });
});

describe("BH1750 Diffuser Compensation & Lux Evaluation", () => {
  it("applies diffuser factor unless already compensated by firmware", () => {
    expect(computeCompensatedLux(1000, 1.2, false)).toBe(1200);
    expect(computeCompensatedLux(1000, 1.2, true)).toBe(1000);
    expect(computeCompensatedLux(-5, 1.2, false)).toBe(0);
    expect(computeCompensatedLux(null, 1.2, false)).toBeNull();
  });

  it("evaluates daytime lux against plant light profile thresholds", () => {
    expect(evaluateLuxExposure([], 800, 5000).status).toBe("no_data");
    expect(evaluateLuxExposure([5, 8, 2500, 3200], 800, 5000)).toEqual({
      status: "optimal",
      avg_daytime_lux: 2850,
      peak_lux: 3200,
    });
    expect(evaluateLuxExposure([300, 400], 800, 5000).status).toBe("too_dark");
    expect(evaluateLuxExposure([9000, 11000], 800, 5000).status).toBe("too_bright");
  });
});

describe("2x AAA Ultimate Lithium Battery Curve", () => {
  it("maps millivolts to percentage with clamping", () => {
    expect(computeBatteryPct(2000)).toBe(0);
    expect(computeBatteryPct(2200)).toBe(0);
    expect(computeBatteryPct(2700)).toBe(25);
    expect(computeBatteryPct(3000)).toBe(85);
    expect(computeBatteryPct(3150)).toBe(100);
    expect(computeBatteryPct(3300)).toBe(100);
    expect(computeBatteryPct(null)).toBeNull();
  });
});
