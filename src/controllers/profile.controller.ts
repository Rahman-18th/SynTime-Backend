import fs from "fs";
import path from "path";
import type { Response } from "express";
import { z } from "zod";

import type { AuthRequest } from "../middleware/auth.middleware.js";
import {
  profileAvatarDirectory,
  removeUploadedFileSafely,
  verifyUploadedFileSignature,
} from "../middleware/upload.middleware.js";

import {
  getEmployeeProfile,
  updateEmployeeAvatar,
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

export function buildAvatarUrl(
  avatarPath?: string | null,
  updatedAt?: Date | null
): string | null {
  if (!avatarPath || avatarPath.trim().length === 0) {
    return null;
  }

  const version = (updatedAt ?? new Date()).getTime();
  return `/profile/me/avatar?v=${version}`;
}

function formatProfilePayload(
  profile: NonNullable<Awaited<ReturnType<typeof getEmployeeProfile>>>
) {
  return {
    name: [profile.firstName, profile.lastName].filter(Boolean).join(" "),
    employeeId: profile.employeeNumber,
    company: profile.company.name,
    department: profile.department.name,
    position: profile.position ?? "",
    workType: profile.workType ?? "",
    email: profile.user?.email ?? profile.email,
    phone: profile.phone ?? "",
    location: profile.office.address ?? profile.office.name,
    avatarUrl: buildAvatarUrl(profile.avatarPath, profile.updatedAt),
  };
}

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

    return successResponse(
      res,
      200,
      "Profile retrieved successfully",
      formatProfilePayload(profile)
    );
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

    const updated = await updateEmployeeProfile(
      BigInt(employeeId),
      BigInt(userId),
      {
        firstName,
        lastName,
        email,
        phone,
      }
    );

    if (!updated) {
      return errorResponse(res, 404, "Employee profile not found");
    }

    return successResponse(
      res,
      200,
      "Profile updated successfully",
      formatProfilePayload(updated)
    );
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

export async function uploadMyAvatar(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      if (req.file?.path) {
        await removeUploadedFileSafely(req.file.path);
      }
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    if (!req.file) {
      return errorResponse(res, 400, "Profile photo file is required");
    }

    const isValidSignature = await verifyUploadedFileSignature(
      req.file.path,
      req.file.mimetype
    );

    if (!isValidSignature) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(
        res,
        400,
        "Invalid image file signature. Only valid JPG and PNG images are allowed"
      );
    }

    const storedFilename = path.basename(req.file.path);
    const result = await updateEmployeeAvatar(BigInt(employeeId), storedFilename);

    if (!result) {
      await removeUploadedFileSafely(req.file.path);
      return errorResponse(res, 404, "Employee profile not found");
    }

    if (result.previousAvatarPath && result.previousAvatarPath !== storedFilename) {
      const oldSafeName = path.basename(result.previousAvatarPath);
      const oldPath = path.resolve(profileAvatarDirectory, oldSafeName);
      if (oldPath.startsWith(path.resolve(profileAvatarDirectory) + path.sep)) {
        await removeUploadedFileSafely(oldPath);
      }
    }

    return successResponse(
      res,
      200,
      "Profile photo updated successfully",
      formatProfilePayload(result.updated)
    );
  } catch (error) {
    if (req.file?.path) {
      await removeUploadedFileSafely(req.file.path);
    }

    console.error("Upload profile avatar error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}

export async function deleteMyAvatar(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const result = await updateEmployeeAvatar(BigInt(employeeId), null);

    if (!result) {
      return errorResponse(res, 404, "Employee profile not found");
    }

    if (result.previousAvatarPath) {
      const oldSafeName = path.basename(result.previousAvatarPath);
      const oldPath = path.resolve(profileAvatarDirectory, oldSafeName);
      if (oldPath.startsWith(path.resolve(profileAvatarDirectory) + path.sep)) {
        await removeUploadedFileSafely(oldPath);
      }
    }

    return successResponse(
      res,
      200,
      "Profile photo removed successfully",
      formatProfilePayload(result.updated)
    );
  } catch (error) {
    console.error("Delete profile avatar error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}

export async function getMyAvatar(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const profile = await getEmployeeProfile(BigInt(employeeId));

    if (!profile || !profile.avatarPath) {
      return errorResponse(res, 404, "Profile photo not found");
    }

    const safeFileName = path.basename(profile.avatarPath);
    const resolvedDir = path.resolve(profileAvatarDirectory);
    const resolvedPath = path.resolve(profileAvatarDirectory, safeFileName);

    if (
      !resolvedPath.startsWith(resolvedDir + path.sep) ||
      !fs.existsSync(resolvedPath)
    ) {
      return errorResponse(res, 404, "Profile photo file is missing on server");
    }

    const extension = path.extname(safeFileName).toLowerCase();
    const contentType = extension === ".png" ? "image/png" : "image/jpeg";

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("Content-Type", contentType);

    return res.sendFile(resolvedPath);
  } catch (error) {
    console.error("Get profile avatar error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}
