import type { Request, Response } from "express";

import type { AuthRequest } from "../middleware/auth.middleware.js";

import {
  createBulkSchedules,
  createSchedule,
  getAllSchedules,
  getEmployeeMySchedule,
  getScheduleById,
  updateSchedule,
} from "../services/schedule.service.js";
import { getConfiguredTimezoneOffsetMinutes } from "../services/setting.service.js";
import { getTodayWorkDate } from "../utils/attendance-time.js";

import { isPrismaKnownError } from "../utils/prisma-error.js";

import { errorResponse, serializeValue as serializeBigInt, successResponse } from "../utils/api-response.js";
import { writeAuditLog } from "../utils/audit.js";
import { getAuditContext } from "../utils/audit-context.js";
import {
  parseId,
  parseIsoDateOnly,
  parsePositiveInteger,
  resolveScopedCompanyId,
} from "../utils/request-parsers.js";

function parseReferenceId(value: unknown): bigint {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error("INVALID_REFERENCE_ID");
  }

  try {
    const id = BigInt(value);

    if (id <= 0n) {
      throw new Error();
    }

    return id;
  } catch {
    throw new Error("INVALID_REFERENCE_ID");
  }
}

function parseWorkDate(value: unknown): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("INVALID_WORK_DATE");
  }

  const [year, month, day] = value.split("-").map(Number) as [number, number, number];

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("INVALID_WORK_DATE");
  }

  return date;
}

function handleInvalidScheduleId(error: unknown, res: Response) {
  if (error instanceof Error && error.message === "INVALID_ID") {
    errorResponse(res, 400, "Invalid schedule ID");

    return true;
  }

  return false;
}

/*
|--------------------------------------------------------------------------
| GET /api/schedules
|--------------------------------------------------------------------------
*/

export async function index(req: AuthRequest, res: Response) {
  try {
    const page = parsePositiveInteger(req.query.page, "page");
    const limit = parsePositiveInteger(req.query.limit, "limit");

    if (limit !== undefined && limit > 100) {
      return errorResponse(res, 400, "Limit cannot exceed 100");
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;

    if (
      status &&
      !["scheduled", "off", "holiday", "leave", "permission"].includes(status)
    ) {
      return errorResponse(res, 400, "Invalid schedule status");
    }

    const startDate = parseIsoDateOnly(req.query.startDate, "INVALID_WORK_DATE");
    const endDate = parseIsoDateOnly(req.query.endDate, "INVALID_WORK_DATE");
    const companyId = resolveScopedCompanyId(req);

    const result = await getAllSchedules({
      ...(page !== undefined && { page }),
      ...(limit !== undefined && { limit }),
      ...(search && { search }),
      ...(status && { status }),
      ...(startDate && { startDate }),
      ...(endDate && { endDate }),
      ...(companyId !== undefined && { companyId }),
    });

    const totalPages = result.paginationEnabled
      ? Math.ceil(result.total / result.limit)
      : result.total > 0
        ? 1
        : 0;

    return successResponse(
      res,
      200,
      "Schedules retrieved successfully",
      serializeBigInt(result.schedules),
      {
        page: result.paginationEnabled ? result.page : 1,
        limit: result.paginationEnabled ? result.limit : result.total,
        total: result.total,
        totalPages,
        hasNextPage: result.paginationEnabled && result.page < totalPages,
        hasPreviousPage: result.paginationEnabled && result.page > 1,
        summary: result.summary,
      }
    );
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INVALID_PAGE") {
        return errorResponse(res, 400, "Page must be a positive integer");
      }
      if (error.message === "INVALID_LIMIT") {
        return errorResponse(res, 400, "Limit must be a positive integer");
      }
      if (error.message === "INVALID_WORK_DATE") {
        return errorResponse(res, 400, "Invalid date format. Use YYYY-MM-DD");
      }
      if (error.message === "INVALID_ID") {
        return errorResponse(res, 400, "Invalid company ID");
      }
    }

    console.error("Get schedules error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| GET /api/schedules/my
|--------------------------------------------------------------------------
*/

export async function mySchedule(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const offsetMinutes = await getConfiguredTimezoneOffsetMinutes();
    const today = getTodayWorkDate(offsetMinutes);

    const data = await getEmployeeMySchedule(BigInt(employeeId), today);

    if (!data) {
      return errorResponse(res, 404, "Employee not found");
    }

    return successResponse(res, 200, "Schedule retrieved successfully", data);
  } catch (error) {
    console.error("Get employee schedule error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| GET /api/schedules/:id
|--------------------------------------------------------------------------
*/

export async function show(req: Request, res: Response) {
  try {
    const id = parseId(req.params.id);

    const schedule = await getScheduleById(id);

    if (!schedule) {
      return errorResponse(res, 404, "Schedule not found");
    }

    return successResponse(
      res,
      200,
      "Schedule retrieved successfully",
      serializeBigInt(schedule)
    );
  } catch (error) {
    if (handleInvalidScheduleId(error, res)) {
      return;
    }

    console.error("Get schedule error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| POST /api/schedules
|--------------------------------------------------------------------------
*/

export async function store(req: AuthRequest, res: Response) {
  try {
    if (!req.body || Object.keys(req.body).length === 0) {
      return errorResponse(res, 400, "Request body is required");
    }

    const { employeeId, shiftId, officeId, workDate, status } = req.body;

    if (!employeeId || !shiftId || !officeId || !workDate) {
      return errorResponse(
        res,
        400,
        "employeeId, shiftId, officeId and workDate are required"
      );
    }

    const allowedStatuses = ["scheduled", "off", "holiday"];

    if (status !== undefined && !allowedStatuses.includes(status)) {
      return errorResponse(res, 400, "Invalid schedule status");
    }

    const schedule = await createSchedule({
      employeeId: parseReferenceId(employeeId),

      shiftId: parseReferenceId(shiftId),

      officeId: parseReferenceId(officeId),

      workDate: parseWorkDate(workDate),

      ...(status !== undefined && {
        status,
      }),
    });

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),

      action: "schedule.created",

      entityType: "schedule",

      entityId: schedule.id.toString(),

      description: `Created schedule for ${schedule.employee.firstName} on ${schedule.workDate
        .toISOString()
        .slice(0, 10)}`,

      metadata: {
        employeeId: schedule.employeeId.toString(),

        employeeNumber: schedule.employee.employeeNumber,

        shiftId: schedule.shiftId.toString(),

        shiftName: schedule.shift.name,

        officeId: schedule.officeId.toString(),

        officeName: schedule.office.name,

        workDate: schedule.workDate.toISOString().slice(0, 10),

        status: schedule.status,
      },

      ...getAuditContext(req),
    });

    return successResponse(
      res,
      201,
      "Schedule created successfully",
      serializeBigInt(schedule)
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_REFERENCE_ID") {
      return errorResponse(res, 400, "Invalid employee, shift, or office ID");
    }

    if (error instanceof Error && error.message === "INVALID_WORK_DATE") {
      return errorResponse(res, 400, "Invalid work date. Use YYYY-MM-DD");
    }

    if (error instanceof Error && error.message === "INVALID_SCHEDULE_REFERENCE") {
      return errorResponse(res, 400, "Employee, shift, or office does not exist");
    }

    if (error instanceof Error && error.message === "SCHEDULE_COMPANY_MISMATCH") {
      return errorResponse(
        res,
        400,
        "Employee, shift, and office must belong to the same company"
      );
    }

    if (isPrismaKnownError(error)) {
      if (error.code === "P2002") {
        return errorResponse(res, 409, "Employee already has a schedule for this date");
      }

      if (error.code === "P2003") {
        return errorResponse(res, 400, "Invalid employee, shift, or office reference");
      }
    }

    console.error("Create schedule error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| PUT /api/schedules/:id
|--------------------------------------------------------------------------
*/

export async function update(req: AuthRequest, res: Response) {
  try {
    const id = parseId(req.params.id);

    if (!req.body || Object.keys(req.body).length === 0) {
      return errorResponse(res, 400, "Request body is required");
    }

    const { employeeId, shiftId, officeId, workDate, status } = req.body;

    const allowedStatuses = ["scheduled", "off", "holiday"];

    if (status !== undefined && !allowedStatuses.includes(status)) {
      return errorResponse(res, 400, "Invalid schedule status");
    }

    const scheduleData = {
      ...(employeeId !== undefined && {
        employeeId: parseReferenceId(employeeId),
      }),

      ...(shiftId !== undefined && {
        shiftId: parseReferenceId(shiftId),
      }),

      ...(officeId !== undefined && {
        officeId: parseReferenceId(officeId),
      }),

      ...(workDate !== undefined && {
        workDate: parseWorkDate(workDate),
      }),

      ...(status !== undefined && {
        status,
      }),
    };

    if (Object.keys(scheduleData).length === 0) {
      return errorResponse(res, 400, "No fields provided for update");
    }

    const schedule = await updateSchedule(id, scheduleData);

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),

      action: "schedule.updated",

      entityType: "schedule",

      entityId: schedule.id.toString(),

      description: `Updated schedule for ${schedule.employee.firstName} on ${schedule.workDate
        .toISOString()
        .slice(0, 10)}`,

      metadata: {
        updatedFields: Object.keys(req.body ?? {}),

        employeeId: schedule.employeeId.toString(),

        employeeNumber: schedule.employee.employeeNumber,

        shiftId: schedule.shiftId.toString(),

        shiftName: schedule.shift.name,

        officeId: schedule.officeId.toString(),

        officeName: schedule.office.name,

        workDate: schedule.workDate.toISOString().slice(0, 10),

        status: schedule.status,
      },

      ...getAuditContext(req),
    });

    return successResponse(
      res,
      200,
      "Schedule updated successfully",
      serializeBigInt(schedule)
    );
  } catch (error) {
    if (handleInvalidScheduleId(error, res)) {
      return;
    }

    if (error instanceof Error && error.message === "INVALID_REFERENCE_ID") {
      return errorResponse(res, 400, "Invalid employee, shift, or office ID");
    }

    if (error instanceof Error && error.message === "INVALID_WORK_DATE") {
      return errorResponse(res, 400, "Invalid work date. Use YYYY-MM-DD");
    }

    if (error instanceof Error && error.message === "INVALID_SCHEDULE_REFERENCE") {
      return errorResponse(res, 400, "Employee, shift, or office does not exist");
    }

    if (error instanceof Error && error.message === "SCHEDULE_COMPANY_MISMATCH") {
      return errorResponse(
        res,
        400,
        "Employee, shift, and office must belong to the same company"
      );
    }

    if (error instanceof Error && error.message === "SCHEDULE_NOT_FOUND") {
      return errorResponse(res, 404, "Schedule not found");
    }

    if (error instanceof Error && error.message === "SCHEDULE_HAS_ATTENDANCE") {
      return errorResponse(
        res,
        409,
        "Schedule cannot be changed after attendance has been recorded"
      );
    }

    if (isPrismaKnownError(error)) {
      if (error.code === "P2002") {
        return errorResponse(res, 409, "Employee already has a schedule for this date");
      }

      if (error.code === "P2003") {
        return errorResponse(res, 400, "Invalid employee, shift, or office reference");
      }

      if (error.code === "P2025") {
        return errorResponse(res, 404, "Schedule not found");
      }
    }

    console.error("Update schedule error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function storeBulk(req: AuthRequest, res: Response) {
  try {
    const {
      employeeIds,
      shiftId,
      officeId,
      startDate,
      endDate,
      weekdays,
      status,
    } = req.body ?? {};

    if (
      !Array.isArray(employeeIds) ||
      employeeIds.length === 0 ||
      !shiftId ||
      !officeId ||
      !startDate ||
      !endDate
    ) {
      return errorResponse(
        res,
        400,
        "employeeIds, shiftId, officeId, startDate and endDate are required"
      );
    }

    const parsedEmployeeIds = employeeIds.map((id) => parseReferenceId(id));
    const parsedShiftId = parseReferenceId(shiftId);
    const parsedOfficeId = parseReferenceId(officeId);
    const parsedStartDate = parseWorkDate(startDate);
    const parsedEndDate = parseWorkDate(endDate);

    if (parsedEndDate.getTime() < parsedStartDate.getTime()) {
      return errorResponse(res, 400, "endDate cannot be earlier than startDate");
    }

    const daysDifference =
      Math.round(
        (parsedEndDate.getTime() - parsedStartDate.getTime()) /
          (24 * 60 * 60 * 1000)
      ) + 1;

    if (daysDifference > 93) {
      return errorResponse(
        res,
        400,
        "Bulk schedule generation range cannot exceed 93 days"
      );
    }

    const parsedWeekdays =
      Array.isArray(weekdays) && weekdays.length > 0
        ? weekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [1, 2, 3, 4, 5];

    if (parsedWeekdays.length === 0) {
      return errorResponse(res, 400, "Select at least one valid weekday");
    }

    const allowedStatuses = ["scheduled", "off", "holiday"];
    if (status !== undefined && !allowedStatuses.includes(status)) {
      return errorResponse(res, 400, "Invalid schedule status");
    }

    const result = await createBulkSchedules({
      employeeIds: parsedEmployeeIds,
      shiftId: parsedShiftId,
      officeId: parsedOfficeId,
      startDate: parsedStartDate,
      endDate: parsedEndDate,
      weekdays: parsedWeekdays,
      ...(status !== undefined && { status }),
    });

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),
      action: "schedule.bulk_created",
      entityType: "schedule",
      description: `Bulk generated ${result.createdCount} schedule(s) (${result.skippedCount} skipped)`,
      metadata: {
        employeeCount: parsedEmployeeIds.length,
        shiftId: parsedShiftId.toString(),
        officeId: parsedOfficeId.toString(),
        startDate,
        endDate,
        weekdays: parsedWeekdays,
        createdCount: result.createdCount,
        skippedCount: result.skippedCount,
      },
      ...getAuditContext(req),
    });

    return successResponse(
      res,
      201,
      `Generated ${result.createdCount} schedule(s) successfully`,
      result
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_REFERENCE_ID") {
      return errorResponse(res, 400, "Invalid employee, shift, or office ID");
    }
    if (error instanceof Error && error.message === "INVALID_WORK_DATE") {
      return errorResponse(res, 400, "Invalid work date. Use YYYY-MM-DD");
    }
    if (error instanceof Error && error.message === "INVALID_SCHEDULE_REFERENCE") {
      return errorResponse(res, 400, "Employee, shift, or office does not exist");
    }
    if (error instanceof Error && error.message === "SCHEDULE_COMPANY_MISMATCH") {
      return errorResponse(
        res,
        400,
        "All selected employees, shift, and office must belong to the same company"
      );
    }

    console.error("Bulk schedule error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}
