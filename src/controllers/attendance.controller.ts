import fs from "fs";
import path from "path";
import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware.js";
import {
  attendanceSelfieDirectory,
  removeUploadedFileSafely,
  verifyUploadedFileSignature,
} from "../middleware/upload.middleware.js";
import { calculateDistanceMeters } from "../utils/distance.js";
import { writeAuditLog } from "../utils/audit.js";
import { getAuditContext } from "../utils/audit-context.js";
import {
  determineAttendanceStatus,
  formatShiftTime,
  isScheduleToday,
  getTodayWorkDate,
} from "../utils/attendance-time.js";

import {
  clockInAttendance,
  clockOutAttendance,
  getAllAttendances,
  getAttendanceById,
  getMyAttendances,
  getScheduleForAttendance,
  getTodayScheduleByEmployee,
} from "../services/attendance.service.js";

import { errorResponse, serializeValue as serializeBigInt, successResponse } from "../utils/api-response.js";
import {
  parseId,
  parseIsoDateOnly,
  parsePositiveInteger,
  resolveScopedCompanyId,
} from "../utils/request-parsers.js";
import { getConfiguredTimezoneOffsetMinutes } from "../services/setting.service.js";

function parseAttendanceDate(value: unknown): Date | undefined {
  return parseIsoDateOnly(value, "INVALID_ATTENDANCE_DATE");
}

function parseBooleanField(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    return value.trim().toLowerCase() === "true";
  }

  return false;
}

function parseDeviceId(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 128) : null;
}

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

    if (status && !["present", "late", "leave", "permission"].includes(status)) {
      return errorResponse(
        res,
        400,
        "Invalid attendance status. Use present, late, leave, or permission."
      );
    }

    const date = parseAttendanceDate(req.query.date);
    const companyId = resolveScopedCompanyId(req);
    const result = await getAllAttendances({
      ...(page !== undefined && { page }),
      ...(limit !== undefined && { limit }),
      ...(search && { search }),
      ...(status && { status }),
      ...(date && { date }),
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
      "Attendances retrieved successfully",
      result.attendances,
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

      if (error.message === "INVALID_ATTENDANCE_DATE") {
        return errorResponse(res, 400, "Invalid attendance date. Use YYYY-MM-DD.");
      }
    }

    console.error("Get attendances error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function show(req: AuthRequest, res: Response) {
  try {
    const id = parseId(req.params.id);
    const companyId = resolveScopedCompanyId(req);

    const attendance = await getAttendanceById(id);

    if (
      !attendance ||
      (companyId !== undefined && attendance.schedule.employee.companyId !== companyId)
    ) {
      return errorResponse(res, 404, "Attendance not found");
    }

    return successResponse(
      res,
      200,
      "Attendance retrieved successfully",
      serializeBigInt(attendance)
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid attendance ID");
    }

    console.error("Get attendance error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function showBySchedule(req: AuthRequest, res: Response) {
  try {
    const scheduleId = parseId(req.params.scheduleId);
    const companyId = resolveScopedCompanyId(req);

    const schedule = await getScheduleForAttendance(scheduleId);

    if (
      !schedule ||
      !schedule.attendance ||
      (companyId !== undefined && schedule.employee.companyId !== companyId)
    ) {
      return errorResponse(res, 404, "Attendance not found for this schedule");
    }

    return successResponse(
      res,
      200,
      "Attendance retrieved successfully",
      serializeBigInt(schedule.attendance)
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid schedule ID");
    }

    console.error("Get attendance by schedule error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function getAttendancePhoto(req: AuthRequest, res: Response) {
  try {
    const id = parseId(req.params.id);
    const type = req.params.type;

    if (type !== "check-in" && type !== "check-out") {
      return errorResponse(res, 400, "Invalid photo type. Use check-in or check-out.");
    }

    const companyId = resolveScopedCompanyId(req);
    const attendance = await getAttendanceById(id);

    if (
      !attendance ||
      (companyId !== undefined && attendance.schedule.employee.companyId !== companyId)
    ) {
      return errorResponse(res, 404, "Attendance not found");
    }

    const storedPath =
      type === "check-in" ? attendance.checkInPhotoPath : attendance.checkOutPhotoPath;

    if (!storedPath) {
      return errorResponse(res, 404, "Attendance photo not found");
    }

    const safeFileName = path.basename(storedPath);
    const resolvedDir = path.resolve(attendanceSelfieDirectory);
    const resolvedPath = path.resolve(attendanceSelfieDirectory, safeFileName);

    if (
      !resolvedPath.startsWith(resolvedDir + path.sep) ||
      !fs.existsSync(resolvedPath)
    ) {
      return errorResponse(res, 404, "Attendance photo file is missing on server");
    }

    const extension = path.extname(safeFileName).toLowerCase();
    const contentType = extension === ".png" ? "image/png" : "image/jpeg";

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("Content-Type", contentType);

    return res.sendFile(resolvedPath);
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid attendance ID");
    }

    console.error("Get attendance photo error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function getClockStatus(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const offsetMinutes = await getConfiguredTimezoneOffsetMinutes();
    const today = getTodayWorkDate(offsetMinutes);

    const schedule = await getTodayScheduleByEmployee(BigInt(employeeId), today);

    if (!schedule) {
      return errorResponse(res, 404, "No schedule found for today");
    }

    const attendance = schedule.attendance;

    const hasCheckedIn = attendance?.checkInAt != null;

    const hasCheckedOut = attendance?.checkOutAt != null;

    let attendanceStatus = "Ready to Clock In";

    if (hasCheckedIn && !hasCheckedOut) {
      attendanceStatus = "Ready to Clock Out";
    }

    if (hasCheckedOut) {
      attendanceStatus = "Attendance Completed";
    }

    function formatTime(value: Date | null | undefined) {
      if (!value) {
        return "--:--";
      }

      const local = new Date(value.getTime() + offsetMinutes * 60 * 1000);

      const hours = local.getUTCHours().toString().padStart(2, "0");

      const minutes = local.getUTCMinutes().toString().padStart(2, "0");

      return `${hours}:${minutes}`;
    }

    function calculateTotalHours() {
      if (!attendance?.checkInAt) {
        return "--";
      }

      const end = attendance.checkOutAt ?? new Date();

      const totalMinutes = Math.max(
        0,
        Math.floor((end.getTime() - attendance.checkInAt.getTime()) / (1000 * 60))
      );

      const hours = Math.floor(totalMinutes / 60);

      const minutes = totalMinutes % 60;

      return `${hours}h ${minutes.toString().padStart(2, "0")}m`;
    }

    return successResponse(res, 200, "Clock status retrieved successfully", {
      employeeName: [schedule.employee.firstName, schedule.employee.lastName]
        .filter(Boolean)
        .join(" "),

      attendanceStatus,

      shiftName: schedule.shift.name,

      shiftTime: `${formatShiftTime(schedule.shift.startTime) ?? "--:--"} - ${
        formatShiftTime(schedule.shift.endTime) ?? "--:--"
      }`,

      checkInTime: formatTime(attendance?.checkInAt),

      checkOutTime: formatTime(attendance?.checkOutAt),

      totalHours: calculateTotalHours(),

      office: {
        name: schedule.office.name,

        address: schedule.office.address ?? "",

        latitude:
          schedule.office.latitude !== null ? Number(schedule.office.latitude) : null,

        longitude:
          schedule.office.longitude !== null ? Number(schedule.office.longitude) : null,

        allowedRadiusMeters: schedule.office.allowedRadiusMeters,
      },

      hasCheckedIn,
      hasCheckedOut,

      attendanceRecordStatus: attendance?.status ?? null,
    });
  } catch (error) {
    console.error("Get clock status error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function clockIn(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    if (!req.body || Object.keys(req.body).length === 0) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 400, "Request body is required");
    }

    const { latitude, longitude } = req.body;
    const isMocked = parseBooleanField(req.body.isMocked);
    const deviceId = parseDeviceId(req.body.deviceId);

    if (isMocked) {
      await removeUploadedFileSafely(req.file?.path);

      await writeAuditLog({
        ...(req.user?.userId && {
          actorUserId: BigInt(req.user.userId),
        }),
        action: "attendance.mock_location_blocked",
        entityType: "attendance",
        description: "Blocked clock-in attempt with mocked location",
        metadata: {
          action: "clock_in",
          employeeId,
          latitude: latitude ?? null,
          longitude: longitude ?? null,
          deviceId,
        },
        ...getAuditContext(req),
      });

      return errorResponse(
        res,
        403,
        "Mock location detected. Attendance cannot be submitted."
      );
    }

    if (!deviceId) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 400, "Device ID is required");
    }

    if (!req.file) {
      return errorResponse(res, 400, "Selfie photo is required");
    }

    const isSignatureValid = await verifyUploadedFileSignature(
      req.file.path,
      req.file.mimetype
    );

    if (!isSignatureValid) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(
        res,
        400,
        "Uploaded selfie content does not match allowed image types (JPG, PNG)"
      );
    }

    if (latitude === undefined || longitude === undefined) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "latitude and longitude are required");
    }

    const parsedEmployeeId = BigInt(employeeId);
    const offsetMinutes = await getConfiguredTimezoneOffsetMinutes();
    const today = getTodayWorkDate(offsetMinutes);

    const schedule = await getTodayScheduleByEmployee(parsedEmployeeId, today);

    if (!schedule) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 404, "No schedule found for today");
    }

    if (
      schedule.employee.registeredDeviceId &&
      schedule.employee.registeredDeviceId !== deviceId
    ) {
      await removeUploadedFileSafely(req.file.path);

      await writeAuditLog({
        ...(req.user?.userId && {
          actorUserId: BigInt(req.user.userId),
        }),
        action: "attendance.device_mismatch_blocked",
        entityType: "attendance",
        description: "Blocked clock-in attempt from unregistered device",
        metadata: {
          action: "clock_in",
          employeeId,
          providedDeviceId: deviceId,
        },
        ...getAuditContext(req),
      });

      return errorResponse(
        res,
        403,
        "Attendance must be submitted from your registered device. Contact HR to reset your device."
      );
    }

    if (schedule.status !== "scheduled") {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Attendance cannot be created for this schedule");
    }

    if (schedule.attendance) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 409, "Employee has already clocked in today");
    }

    if (schedule.office.latitude === null || schedule.office.longitude === null) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Office location is not configured");
    }

    const employeeLatitude = Number(latitude);

    const employeeLongitude = Number(longitude);

    if (Number.isNaN(employeeLatitude) || Number.isNaN(employeeLongitude)) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Latitude and longitude must be valid numbers");
    }

    if (
      employeeLatitude < -90 ||
      employeeLatitude > 90 ||
      employeeLongitude < -180 ||
      employeeLongitude > 180
    ) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Latitude or longitude is out of range");
    }

    const officeLatitude = Number(schedule.office.latitude);

    const officeLongitude = Number(schedule.office.longitude);

    const distanceMeters = calculateDistanceMeters(
      employeeLatitude,
      employeeLongitude,
      officeLatitude,
      officeLongitude
    );

    const allowedRadius = schedule.office.allowedRadiusMeters;

    if (distanceMeters > allowedRadius) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 403, "You are outside the allowed office radius", {
        distanceMeters: Math.round(distanceMeters * 100) / 100,
        allowedRadiusMeters: allowedRadius,
      });
    }

    const now = new Date();

    const attendanceStatus = determineAttendanceStatus(
      now,
      schedule.workDate,
      schedule.shift.startTime,
      offsetMinutes
    );

    const attendance = await clockInAttendance({
      employeeId: parsedEmployeeId,

      scheduleId: schedule.id,

      checkInAt: now,

      status: attendanceStatus,

      checkInLatitude: employeeLatitude,

      checkInLongitude: employeeLongitude,

      checkInDistanceMeters: distanceMeters,

      checkInPhotoPath: `attendance-selfies/${req.file.filename}`,

      isMocked: false,

      deviceId,
    });

    return successResponse(
      res,
      201,
      "Clock in successful",
      serializeBigInt(attendance)
    );
  } catch (error) {
    await removeUploadedFileSafely(req.file?.path);

    if (error instanceof Error && error.message === "DEVICE_MISMATCH") {
      return errorResponse(
        res,
        403,
        "Attendance must be submitted from your registered device. Contact HR to reset your device."
      );
    }

    console.error("Clock in error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function clockOut(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    if (!req.body || Object.keys(req.body).length === 0) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 400, "Request body is required");
    }

    const { latitude, longitude } = req.body;
    const isMocked = parseBooleanField(req.body.isMocked);
    const deviceId = parseDeviceId(req.body.deviceId);

    if (isMocked) {
      await removeUploadedFileSafely(req.file?.path);

      await writeAuditLog({
        ...(req.user?.userId && {
          actorUserId: BigInt(req.user.userId),
        }),
        action: "attendance.mock_location_blocked",
        entityType: "attendance",
        description: "Blocked clock-out attempt with mocked location",
        metadata: {
          action: "clock_out",
          employeeId,
          latitude: latitude ?? null,
          longitude: longitude ?? null,
          deviceId,
        },
        ...getAuditContext(req),
      });

      return errorResponse(
        res,
        403,
        "Mock location detected. Attendance cannot be submitted."
      );
    }

    if (!deviceId) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 400, "Device ID is required");
    }

    if (!req.file) {
      return errorResponse(res, 400, "Selfie photo is required");
    }

    const isSignatureValid = await verifyUploadedFileSignature(
      req.file.path,
      req.file.mimetype
    );

    if (!isSignatureValid) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(
        res,
        400,
        "Uploaded selfie content does not match allowed image types (JPG, PNG)"
      );
    }

    if (latitude === undefined || longitude === undefined) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "latitude and longitude are required");
    }

    const offsetMinutes = await getConfiguredTimezoneOffsetMinutes();
    const today = getTodayWorkDate(offsetMinutes);

    const schedule = await getTodayScheduleByEmployee(BigInt(employeeId), today);

    if (!schedule) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 404, "No schedule found for today");
    }

    if (
      schedule.employee.registeredDeviceId &&
      schedule.employee.registeredDeviceId !== deviceId
    ) {
      await removeUploadedFileSafely(req.file?.path);

      await writeAuditLog({
        ...(req.user?.userId && {
          actorUserId: BigInt(req.user.userId),
        }),
        action: "attendance.device_mismatch_blocked",
        entityType: "attendance",
        description: "Blocked clock-out attempt from unregistered device",
        metadata: {
          action: "clock_out",
          employeeId,
          providedDeviceId: deviceId,
        },
        ...getAuditContext(req),
      });

      return errorResponse(
        res,
        403,
        "Attendance must be submitted from your registered device. Contact HR to reset your device."
      );
    }

    const attendance = schedule.attendance;

    if (!attendance) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 404, "Employee has not clocked in today");
    }

    if (attendance.checkOutAt) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 409, "Employee has already clocked out");
    }

    if (schedule.office.latitude === null || schedule.office.longitude === null) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Office location is not configured");
    }

    const employeeLatitude = Number(latitude);

    const employeeLongitude = Number(longitude);

    if (Number.isNaN(employeeLatitude) || Number.isNaN(employeeLongitude)) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Latitude and longitude must be valid numbers");
    }

    if (
      employeeLatitude < -90 ||
      employeeLatitude > 90 ||
      employeeLongitude < -180 ||
      employeeLongitude > 180
    ) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 400, "Latitude or longitude is out of range");
    }

    const officeLatitude = Number(schedule.office.latitude);

    const officeLongitude = Number(schedule.office.longitude);

    const distanceMeters = calculateDistanceMeters(
      employeeLatitude,
      employeeLongitude,
      officeLatitude,
      officeLongitude
    );

    const allowedRadius = schedule.office.allowedRadiusMeters;

    if (distanceMeters > allowedRadius) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(
        res,
        403,
        `You are outside the allowed office radius. Distance: ${
          Math.round(distanceMeters * 100) / 100
        }m, allowed: ${allowedRadius}m`
      );
    }

    const updatedAttendance = await clockOutAttendance(attendance.id, {
      checkOutAt: new Date(),

      checkOutLatitude: employeeLatitude,

      checkOutLongitude: employeeLongitude,

      checkOutDistanceMeters: distanceMeters,

      checkOutPhotoPath: `attendance-selfies/${req.file.filename}`,

      deviceId,
    });

    return successResponse(
      res,
      200,
      "Clock out successful",
      serializeBigInt(updatedAttendance)
    );
  } catch (error) {
    await removeUploadedFileSafely(req.file?.path);
    console.error("Clock out error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function getMyAttendanceHistory(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const monthRaw = req.query.month;
    const yearRaw = req.query.year;

    let month: number | undefined;
    let year: number | undefined;

    if (typeof monthRaw === "string" && typeof yearRaw === "string") {
      month = Number(monthRaw);
      year = Number(yearRaw);

      if (!Number.isInteger(month) || month < 1 || month > 12) {
        return errorResponse(res, 400, "Month must be between 1 and 12");
      }

      if (!Number.isInteger(year) || year < 2000) {
        return errorResponse(res, 400, "Year is invalid");
      }
    }

    const attendances = await getMyAttendances(BigInt(employeeId), month, year);

    const data = attendances.map((item: (typeof attendances)[0]) => ({
      date: item.schedule.workDate.toISOString().split("T")[0],

      checkInAt: item.checkInAt,

      checkOutAt: item.checkOutAt,

      status: item.status,

      location: item.schedule.office.name,
    }));

    return successResponse(res, 200, "Attendance history retrieved successfully", data);
  } catch (error) {
    console.error("Get attendance history error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}
