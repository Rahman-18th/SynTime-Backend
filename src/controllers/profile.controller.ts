import type { Response } from "express";
import { z } from "zod";

import type { AuthRequest } from "../middleware/auth.middleware.js";

import {
  getEmployeeProfile,
  updateEmployeeProfile,
} from "../services/profile.service.js";

import { errorResponse, successResponse } from "../utils/api-response.js";
import { isPrismaKnownError } from "../utils/prisma-error.js";

const updateProfileSchema = z
  .object({
    name: z
      .string({ error: "Name is required" })
      .trim()
      .min(1, "Name is required")
      .max(150, "Name must not exceed 150 characters"),
    email: z
      .string({ error: "Email is required" })
      .trim()
      .min(1, "Email is required")
      .max(254, "Invalid email")
      .email("Invalid email format")
      .transform((val) => val.toLowerCase()),
    phone: z
      .string()
      .trim()
      .max(40, "Phone must not exceed 40 characters")
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .strict();

export async function myProfile(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const profile = await getEmployeeProfile(BigInt(employeeId));

    if (!profile) {
      return errorResponse(res, 404, "Employee profile not found");
    }

    const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(" ");

    return successResponse(res, 200, "Profile retrieved successfully", {
      name: fullName,

      employeeId: profile.employeeNumber,

      company: profile.company.name,

      department: profile.department.name,

      position: profile.position ?? "",

      workType: profile.workType ?? "",

      email: profile.user?.email ?? profile.email,

      phone: profile.phone ?? "",

      location: profile.office.address ?? profile.office.name,
    });
  } catch (error) {
    console.error("Get profile error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function updateMyProfile(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.userId;
    const employeeId = req.user?.employeeId;

    if (!userId || !employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const parsed = updateProfileSchema.safeParse(req.body);

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldPath = firstIssue?.path.length
        ? `${firstIssue.path.join(".")}: `
        : "";
      const message = firstIssue
        ? `${fieldPath}${firstIssue.message}`
        : "Invalid request payload";

      return errorResponse(
        res,
        400,
        message,
        parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        }))
      );
    }

    const { name, email, phone } = parsed.data;

    const nameParts = name.trim().split(/\s+/);

    const firstName = nameParts.shift() ?? "";

    const lastName = nameParts.length > 0 ? nameParts.join(" ") : null;

    const updated = await updateEmployeeProfile(BigInt(employeeId), BigInt(userId), {
      firstName,
      lastName,
      email,
      phone,
    });

    if (!updated) {
      return errorResponse(res, 404, "Employee profile not found");
    }

    return successResponse(res, 200, "Profile updated successfully", {
      name: [updated.firstName, updated.lastName].filter(Boolean).join(" "),

      employeeId: updated.employeeNumber,

      company: updated.company.name,

      department: updated.department.name,

      position: updated.position ?? "",

      workType: updated.workType ?? "",

      email: updated.user?.email ?? updated.email,

      phone: updated.phone ?? "",

      location: updated.office.address ?? updated.office.name,
    });
  } catch (error) {
    if (isPrismaKnownError(error)) {
      if (error.code === "P2002") {
        return errorResponse(res, 409, "Email is already in use");
      }

      if (error.code === "P2025") {
        return errorResponse(res, 404, "Employee profile not found");
      }
    }

    console.error("Update profile error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}
