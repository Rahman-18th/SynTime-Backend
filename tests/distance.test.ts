import { describe, expect, it } from "vitest";
import { calculateDistanceMeters } from "../src/utils/distance.js";

describe("calculateDistanceMeters", () => {
  it("returns 0 when coordinates are identical", () => {
    const distance = calculateDistanceMeters(-6.2088, 106.8456, -6.2088, 106.8456);
    expect(distance).toBe(0);
  });

  it("calculates realistic distance within office radius (~100m)", () => {
    // ~0.0009 deg latitude is roughly 100 meters
    const distance = calculateDistanceMeters(-6.2, 106.8, -6.2009, 106.8);
    expect(distance).toBeGreaterThan(95);
    expect(distance).toBeLessThan(105);
  });

  it("detects far location outside geofence (>1km)", () => {
    const distance = calculateDistanceMeters(-6.2, 106.8, -6.22, 106.82);
    expect(distance).toBeGreaterThan(3000);
  });
});
