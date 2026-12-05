import prisma from "../config/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { formatShiftTime } from "../utils/attendance-time.js";

async function validateScheduleReferences(
  employeeId: bigint,
  shiftId: bigint,
  officeId: bigint
) {
  const [employee, shift, office] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    }),
    prisma.shift.findUnique({
      where: { id: shiftId },
      select: { id: true, companyId: true },
    }),
    prisma.office.findUnique({
      where: { id: officeId },
      select: { id: true, companyId: true },
    }),
  ]);

  if (!employee || !shift || !office) {
    throw new Error("INVALID_SCHEDULE_REFERENCE");
  }

  if (
    employee.companyId !== shift.companyId ||
    employee.companyId !== office.companyId
  ) {
    throw new Error("SCHEDULE_COMPANY_MISMATCH");
  }
}

export interface ScheduleQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  startDate?: Date;
  endDate?: Date;
  companyId?: bigint;
}

export async function getAllSchedules(options: ScheduleQueryOptions = {}) {
  const baseWhere: Prisma.ScheduleWhereInput = {};
  const employeeFilter: Prisma.EmployeeWhereInput = {};

  if (options.companyId !== undefined) {
    employeeFilter.companyId = options.companyId;
  }

  if (options.search) {
    const search = options.search.trim();
    if (search) {
      employeeFilter.OR = [
        { employeeNumber: { contains: search, mode: "insensitive" } },
        { firstName: { contains: search, mode: "insensitive" } },
        { lastName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }
  }

  if (Object.keys(employeeFilter).length > 0) {
    baseWhere.employee = { is: employeeFilter };
  }

  if (options.startDate || options.endDate) {
    baseWhere.workDate = {
      ...(options.startDate && { gte: options.startDate }),
      ...(options.endDate && { lte: options.endDate }),
    };
  }

  const where: Prisma.ScheduleWhereInput = {
    ...baseWhere,
    ...(options.status && { status: options.status }),
  };

  const paginationEnabled =
    options.page !== undefined || options.limit !== undefined;
  const page = options.page ?? 1;
  const limit = options.limit ?? 10;

  const [schedules, total, totalRecords, scheduled, off, holiday] =
    await prisma.$transaction([
      prisma.schedule.findMany({
        where,
        include: {
          employee: true,
          shift: true,
          office: true,
          attendance: true,
        },
        orderBy: [{ workDate: "desc" }, { createdAt: "desc" }],
        ...(paginationEnabled && {
          skip: (page - 1) * limit,
          take: limit,
        }),
      }),
      prisma.schedule.count({ where }),
      prisma.schedule.count({ where: baseWhere }),
      prisma.schedule.count({ where: { ...baseWhere, status: "scheduled" } }),
      prisma.schedule.count({ where: { ...baseWhere, status: "off" } }),
      prisma.schedule.count({ where: { ...baseWhere, status: "holiday" } }),
    ]);

  return {
    schedules,
    total,
    paginationEnabled,
    page,
    limit,
    summary: {
      totalRecords,
      scheduled,
      off,
      holiday,
    },
  };
}

export async function getScheduleById(id: bigint) {
  return prisma.schedule.findUnique({
    where: { id },
    include: {
      employee: true,
      shift: true,
      office: true,
      attendance: true,
    },
  });
}

function formatDurationMinutes(startTime: Date, endTime: Date): string {
  const startMinutes = startTime.getUTCHours() * 60 + startTime.getUTCMinutes();
  const endMinutes = endTime.getUTCHours() * 60 + endTime.getUTCMinutes();
  let diff = endMinutes - startMinutes;
  if (diff < 0) {
    diff += 24 * 60;
  }

  const hours = Math.floor(diff / 60);
  const minutes = diff % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export async function getEmployeeMySchedule(
  employeeId: bigint,
  today: Date
) {
  const endDate = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [employee, schedules] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        company: true,
        department: true,
        office: true,
      },
    }),
    prisma.schedule.findMany({
      where: {
        employeeId,
        workDate: {
          gte: today,
          lte: endDate,
        },
      },
      include: {
        shift: true,
        office: true,
      },
      orderBy: {
        workDate: "asc",
      },
    }),
  ]);

  if (!employee) {
    return null;
  }

  const todayKey = today.toISOString().split("T")[0]!;
  const scheduleByDate = new Map<string, (typeof schedules)[number]>();

  for (const item of schedules) {
    const key = item.workDate.toISOString().split("T")[0]!;
    scheduleByDate.set(key, item);
  }

  const todaySchedule = scheduleByDate.get(todayKey) ?? null;

  const upcoming: Array<{
    date: string;
    dayTitle: string;
    status: string;
    shiftName: string | null;
    startTime: string | null;
    endTime: string | null;
    location: string | null;
  }> = [];

  for (let offset = 1; offset <= 7; offset++) {
    const nextDate = new Date(today.getTime() + offset * 24 * 60 * 60 * 1000);
    const key = nextDate.toISOString().split("T")[0]!;
    const match = scheduleByDate.get(key);

    const dayTitle =
      offset === 1
        ? "Tomorrow"
        : nextDate.toLocaleDateString("en-US", {
            weekday: "long",
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          });

    upcoming.push({
      date: key,
      dayTitle,
      status: match?.status ?? "off",
      shiftName: match?.shift.name ?? null,
      startTime: match ? formatShiftTime(match.shift.startTime) : null,
      endTime: match ? formatShiftTime(match.shift.endTime) : null,
      location: match?.office.name ?? null,
    });
  }

  return {
    workDate: todayKey,
    company: employee.company.name,
    department: employee.department.name,
    workLocation:
      todaySchedule?.office.address ??
      todaySchedule?.office.name ??
      employee.office.address ??
      employee.office.name,
    officeName: todaySchedule?.office.name ?? employee.office.name,
    today: todaySchedule
      ? {
          status: todaySchedule.status,
          shiftName: todaySchedule.shift.name,
          startTime: formatShiftTime(todaySchedule.shift.startTime) ?? "--:--",
          endTime: formatShiftTime(todaySchedule.shift.endTime) ?? "--:--",
          duration: formatDurationMinutes(
            todaySchedule.shift.startTime,
            todaySchedule.shift.endTime
          ),
        }
      : null,
    upcoming,
  };
}

export async function createSchedule(data: {
  employeeId: bigint;
  shiftId: bigint;
  officeId: bigint;
  workDate: Date;
  status?: string;
}) {
  await validateScheduleReferences(data.employeeId, data.shiftId, data.officeId);

  return prisma.schedule.create({
    data: {
      employeeId: data.employeeId,
      shiftId: data.shiftId,
      officeId: data.officeId,
      workDate: data.workDate,
      ...(data.status !== undefined && { status: data.status }),
    },
    include: {
      employee: true,
      shift: true,
      office: true,
      attendance: true,
    },
  });
}

export async function createBulkSchedules(data: {
  employeeIds: bigint[];
  shiftId: bigint;
  officeId: bigint;
  startDate: Date;
  endDate: Date;
  weekdays: number[];
  status?: string;
  skipExisting?: boolean;
}) {
  const [shift, office, employees] = await Promise.all([
    prisma.shift.findUnique({
      where: { id: data.shiftId },
      select: { id: true, companyId: true },
    }),
    prisma.office.findUnique({
      where: { id: data.officeId },
      select: { id: true, companyId: true },
    }),
    prisma.employee.findMany({
      where: {
        id: { in: data.employeeIds },
      },
      select: { id: true, companyId: true },
    }),
  ]);

  if (!shift || !office || employees.length !== data.employeeIds.length) {
    throw new Error("INVALID_SCHEDULE_REFERENCE");
  }

  for (const emp of employees) {
    if (emp.companyId !== shift.companyId || emp.companyId !== office.companyId) {
      throw new Error("SCHEDULE_COMPANY_MISMATCH");
    }
  }

  const allowedWeekdays = new Set(data.weekdays);
  const targetDates: Date[] = [];

  for (
    let cursor = new Date(data.startDate.getTime());
    cursor.getTime() <= data.endDate.getTime();
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000)
  ) {
    if (allowedWeekdays.has(cursor.getUTCDay())) {
      targetDates.push(new Date(cursor.getTime()));
    }
  }

  if (targetDates.length === 0) {
    return { createdCount: 0, skippedCount: 0 };
  }

  const rowsToInsert: Prisma.ScheduleCreateManyInput[] = [];
  for (const empId of data.employeeIds) {
    for (const workDate of targetDates) {
      rowsToInsert.push({
        employeeId: empId,
        shiftId: data.shiftId,
        officeId: data.officeId,
        workDate,
        status: data.status ?? "scheduled",
      });
    }
  }

  const result = await prisma.schedule.createMany({
    data: rowsToInsert,
    skipDuplicates: data.skipExisting ?? true,
  });

  return {
    createdCount: result.count,
    skippedCount: rowsToInsert.length - result.count,
  };
}

export async function updateSchedule(
  id: bigint,
  data: {
    employeeId?: bigint;
    shiftId?: bigint;
    officeId?: bigint;
    workDate?: Date;
    status?: string;
  }
) {
  const existing = await prisma.schedule.findUnique({
    where: { id },
    select: {
      employeeId: true,
      shiftId: true,
      officeId: true,
      attendance: { select: { id: true } },
    },
  });

  if (!existing) {
    throw new Error("SCHEDULE_NOT_FOUND");
  }

  if (existing.attendance) {
    throw new Error("SCHEDULE_HAS_ATTENDANCE");
  }

  const employeeId = data.employeeId ?? existing.employeeId;
  const shiftId = data.shiftId ?? existing.shiftId;
  const officeId = data.officeId ?? existing.officeId;

  await validateScheduleReferences(employeeId, shiftId, officeId);

  return prisma.schedule.update({
    where: { id },
    data: {
      ...(data.employeeId !== undefined && { employeeId: data.employeeId }),
      ...(data.shiftId !== undefined && { shiftId: data.shiftId }),
      ...(data.officeId !== undefined && { officeId: data.officeId }),
      ...(data.workDate !== undefined && { workDate: data.workDate }),
      ...(data.status !== undefined && { status: data.status }),
    },
    include: {
      employee: true,
      shift: true,
      office: true,
      attendance: true,
    },
  });
}
