import prisma from "../config/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";

interface AttendanceQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  date?: Date;
  companyId?: bigint;
}

export async function getAllAttendances(options: AttendanceQueryOptions = {}) {
  const scheduleFilter: Prisma.ScheduleWhereInput = {};
  const employeeFilter: Prisma.EmployeeWhereInput = {};

  if (options.companyId !== undefined) {
    employeeFilter.companyId = options.companyId;
  }

  if (options.search) {
    const search = options.search.trim();

    if (search) {
      employeeFilter.OR = [
        {
          employeeNumber: {
            contains: search,
            mode: "insensitive",
          },
        },
        {
          firstName: {
            contains: search,
            mode: "insensitive",
          },
        },
        {
          lastName: {
            contains: search,
            mode: "insensitive",
          },
        },
        {
          email: {
            contains: search,
            mode: "insensitive",
          },
        },
      ];
    }
  }

  if (Object.keys(employeeFilter).length > 0) {
    scheduleFilter.employee = { is: employeeFilter };
  }

  if (options.date) {
    const startDate = options.date;
    const endDate = new Date(startDate.getTime() + 24 * 60 * 60 * 1000);

    scheduleFilter.workDate = {
      gte: startDate,
      lt: endDate,
    };
  }

  const baseWhere: Prisma.AttendanceWhereInput =
    Object.keys(scheduleFilter).length > 0
      ? {
          schedule: {
            is: scheduleFilter,
          },
        }
      : {};

  const where: Prisma.AttendanceWhereInput = {
    ...baseWhere,
    ...(options.status && {
      status: options.status,
    }),
  };

  const paginationEnabled = options.page !== undefined || options.limit !== undefined;
  const page = options.page ?? 1;
  const limit = options.limit ?? 10;

  const [attendances, total, totalRecords, present, late, incomplete] =
    await prisma.$transaction([
      prisma.attendance.findMany({
        where,
        include: {
          schedule: {
            include: {
              employee: true,
              shift: true,
              office: true,
            },
          },
        },
        orderBy: [
          {
            schedule: {
              workDate: "desc",
            },
          },
          {
            createdAt: "desc",
          },
        ],
        ...(paginationEnabled && {
          skip: (page - 1) * limit,
          take: limit,
        }),
      }),
      prisma.attendance.count({
        where,
      }),
      prisma.attendance.count({
        where: baseWhere,
      }),
      prisma.attendance.count({
        where: {
          ...baseWhere,
          status: "present",
        },
      }),
      prisma.attendance.count({
        where: {
          ...baseWhere,
          status: "late",
        },
      }),
      prisma.attendance.count({
        where: {
          ...baseWhere,
          checkOutAt: null,
        },
      }),
    ]);

  return {
    attendances,
    total,
    paginationEnabled,
    page,
    limit,
    summary: {
      totalRecords,
      present,
      late,
      incomplete,
    },
  };
}

export async function getAttendanceById(id: bigint) {
  return prisma.attendance.findUnique({
    where: { id },
    include: {
      schedule: {
        include: {
          employee: true,
          shift: true,
          office: true,
        },
      },
    },
  });
}

export async function clockInAttendance(data: {
  employeeId: bigint;
  scheduleId: bigint;
  checkInAt: Date;
  status: string;

  checkInLatitude: number;
  checkInLongitude: number;
  checkInDistanceMeters: number;
  checkInPhotoPath?: string;
  isMocked?: boolean;
  deviceId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: data.employeeId },
      select: { registeredDeviceId: true },
    });

    if (!employee) {
      throw new Error("EMPLOYEE_NOT_FOUND");
    }

    if (
      employee.registeredDeviceId &&
      employee.registeredDeviceId !== data.deviceId
    ) {
      throw new Error("DEVICE_MISMATCH");
    }

    if (!employee.registeredDeviceId) {
      await tx.employee.updateMany({
        where: {
          id: data.employeeId,
          registeredDeviceId: null,
        },
        data: {
          registeredDeviceId: data.deviceId,
          deviceBoundAt: data.checkInAt,
        },
      });
    }

    return tx.attendance.create({
      data: {
        scheduleId: data.scheduleId,
        checkInAt: data.checkInAt,
        status: data.status,

        checkInLatitude: data.checkInLatitude,
        checkInLongitude: data.checkInLongitude,
        checkInDistanceMeters: data.checkInDistanceMeters,
        ...(data.checkInPhotoPath !== undefined && {
          checkInPhotoPath: data.checkInPhotoPath,
        }),
        isMocked: data.isMocked ?? false,
        deviceId: data.deviceId,
      },
    });
  });
}

export async function clockOutAttendance(
  id: bigint,
  data: {
    checkOutAt: Date;
    checkOutLatitude: number;
    checkOutLongitude: number;
    checkOutDistanceMeters: number;
    checkOutPhotoPath?: string;
    deviceId?: string | null;
  }
) {
  return prisma.attendance.update({
    where: { id },
    data: {
      checkOutAt: data.checkOutAt,

      checkOutLatitude: data.checkOutLatitude,

      checkOutLongitude: data.checkOutLongitude,

      checkOutDistanceMeters: data.checkOutDistanceMeters,

      ...(data.checkOutPhotoPath !== undefined && {
        checkOutPhotoPath: data.checkOutPhotoPath,
      }),

      ...(data.deviceId !== undefined &&
        data.deviceId !== null && {
          deviceId: data.deviceId,
        }),
    },
  });
}

export async function getAttendanceBySchedule(scheduleId: bigint) {
  return prisma.attendance.findUnique({
    where: {
      scheduleId,
    },
  });
}

export async function getScheduleForAttendance(scheduleId: bigint) {
  return prisma.schedule.findUnique({
    where: {
      id: scheduleId,
    },
    include: {
      shift: true,
      employee: true,
      office: true,
      attendance: true,
    },
  });
}

export async function getTodayScheduleByEmployee(employeeId: bigint, workDate: Date) {
  return prisma.schedule.findUnique({
    where: {
      employeeId_workDate: {
        employeeId,
        workDate,
      },
    },
    include: {
      employee: true,
      shift: true,
      office: true,
      attendance: true,
    },
  });
}

export async function getMyAttendances(
  employeeId: bigint,
  month?: number,
  year?: number
) {
  let dateFilter;

  if (month && year) {
    const startDate = new Date(Date.UTC(year, month - 1, 1));

    const endDate = new Date(Date.UTC(year, month, 1));

    dateFilter = {
      gte: startDate,
      lt: endDate,
    };
  }

  return prisma.attendance.findMany({
    where: {
      schedule: {
        employeeId,
        ...(dateFilter && {
          workDate: dateFilter,
        }),
      },
    },
    include: {
      schedule: {
        include: {
          office: true,
          shift: true,
        },
      },
    },
    orderBy: {
      schedule: {
        workDate: "desc",
      },
    },
  });
}
