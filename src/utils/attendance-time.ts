export function getShiftStartDateTime(
  workDate: Date,
  shiftStartTime: Date,
  customOffsetMinutes?: number
): Date {
  const timezoneOffsetMinutes =
    customOffsetMinutes ?? Number(process.env.TIMEZONE_OFFSET_MINUTES ?? 420);

  const year = workDate.getUTCFullYear();
  const month = workDate.getUTCMonth();
  const day = workDate.getUTCDate();

  const hours = shiftStartTime.getUTCHours();
  const minutes = shiftStartTime.getUTCMinutes();
  const seconds = shiftStartTime.getUTCSeconds();

  const shiftAsUtc = Date.UTC(year, month, day, hours, minutes, seconds);

  return new Date(shiftAsUtc - timezoneOffsetMinutes * 60 * 1000);
}

export function determineAttendanceStatus(
  checkInAt: Date,
  workDate: Date,
  shiftStartTime: Date,
  customOffsetMinutes?: number
): "present" | "late" {
  const toleranceMinutes = Number(process.env.LATE_TOLERANCE_MINUTES ?? 10);

  const shiftStart = getShiftStartDateTime(
    workDate,
    shiftStartTime,
    customOffsetMinutes
  );

  const lateThreshold = new Date(
    shiftStart.getTime() + toleranceMinutes * 60 * 1000
  );

  return checkInAt.getTime() <= lateThreshold.getTime() ? "present" : "late";
}

export function isScheduleToday(
  workDate: Date,
  customOffsetMinutes?: number
): boolean {
  const timezoneOffsetMinutes =
    customOffsetMinutes ?? Number(process.env.TIMEZONE_OFFSET_MINUTES ?? 420);

  const now = new Date();
  const localNow = new Date(now.getTime() + timezoneOffsetMinutes * 60 * 1000);

  return (
    workDate.getUTCFullYear() === localNow.getUTCFullYear() &&
    workDate.getUTCMonth() === localNow.getUTCMonth() &&
    workDate.getUTCDate() === localNow.getUTCDate()
  );
}

export function getTodayWorkDate(customOffsetMinutes?: number): Date {
  const timezoneOffsetMinutes =
    customOffsetMinutes ?? Number(process.env.TIMEZONE_OFFSET_MINUTES ?? 420);

  const now = new Date();
  const localNow = new Date(now.getTime() + timezoneOffsetMinutes * 60 * 1000);

  return new Date(
    Date.UTC(
      localNow.getUTCFullYear(),
      localNow.getUTCMonth(),
      localNow.getUTCDate()
    )
  );
}

export function formatShiftTime(value: Date | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const hours = value.getUTCHours().toString().padStart(2, "0");
  const minutes = value.getUTCMinutes().toString().padStart(2, "0");

  return `${hours}:${minutes}`;
}
