/// <reference types="node" />

import { beforeEach, describe, expect, it } from "vitest";

import {
  determineAttendanceStatus,
  formatShiftTime,
  getShiftStartDateTime,
} from "../src/utils/attendance-time.js";

describe("attendance time", () => {
  beforeEach(() => {
    process.env.TIMEZONE_OFFSET_MINUTES = "420";
    process.env.LATE_TOLERANCE_MINUTES = "10";
  });

  it("converts 09:00 WIB to 02:00 UTC", () => {
    const workDate = new Date("2026-09-18T00:00:00.000Z");
    const shiftStartTime = new Date("1970-01-01T09:00:00.000Z");
    const result = getShiftStartDateTime(workDate, shiftStartTime);

    expect(result.toISOString()).toBe("2026-09-18T02:00:00.000Z");
  });

  it("supports custom timezone offset from SystemSettings", () => {
    const workDate = new Date("2026-09-18T00:00:00.000Z");
    const shiftStartTime = new Date("1970-01-01T09:00:00.000Z");
    // Asia/Makassar (WITA = UTC+8 = 480 minutes)
    const result = getShiftStartDateTime(workDate, shiftStartTime, 480);

    expect(result.toISOString()).toBe("2026-09-18T01:00:00.000Z");
  });

  it("marks check-in within 10 minute tolerance as present", () => {
    const workDate = new Date("2026-09-18T00:00:00.000Z");
    const shiftStartTime = new Date("1970-01-01T09:00:00.000Z");
    const checkInAt = new Date("2026-09-18T02:10:00.000Z");

    const result = determineAttendanceStatus(checkInAt, workDate, shiftStartTime);
    expect(result).toBe("present");
  });

  it("marks check-in after tolerance as late", () => {
    const workDate = new Date("2026-09-18T00:00:00.000Z");
    const shiftStartTime = new Date("1970-01-01T09:00:00.000Z");
    const checkInAt = new Date("2026-09-18T02:11:00.000Z");

    const result = determineAttendanceStatus(checkInAt, workDate, shiftStartTime);
    expect(result).toBe("late");
  });

  it("formats PostgreSQL @db.Time shift hours without applying +7h offset", () => {
    const shiftTime = new Date("1970-01-01T08:30:00.000Z");
    expect(formatShiftTime(shiftTime)).toBe("08:30");
    expect(formatShiftTime(null)).toBeNull();
  });
});
