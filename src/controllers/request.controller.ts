import fs from "fs";
import path from "path";
import type { Request, Response } from "express";

import type { AuthRequest } from "../middleware/auth.middleware.js";

import {
  removeUploadedFileSafely,
  uploadDirectory,
  verifyUploadedFileSignature,
} from "../middleware/upload.middleware.js";

import {
  createRequest,
  getAllRequests,
  getRequestById,
  getRequestsByEmployee,
  reviewRequest,
} from "../services/request.service.js";

import { isPrismaKnownError } from "../utils/prisma-error.js";

import { createNotification } from "../services/notification.service.js";

import {
  createRequestAttachment,
  getAttachmentsByRequest,
  getRequestAttachmentById,
} from "../services/request-attachment.service.js";

import { errorResponse, serializeValue as serializeBigInt, successResponse } from "../utils/api-response.js";
import { writeAuditLog } from "../utils/audit.js";
import { getAuditContext } from "../utils/audit-context.js";
import {
  parseId,
  parsePositiveInteger,
  resolveScopedCompanyId,
} from "../utils/request-parsers.js";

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
    const allowedStatuses = ["pending", "approved", "rejected"];

    if (status && !allowedStatuses.includes(status)) {
      return errorResponse(res, 400, "Invalid request status");
    }

    const type = typeof req.query.type === "string" ? req.query.type : undefined;
    const allowedTypes = ["leave", "permission", "attendance_correction"];

    if (type && !allowedTypes.includes(type)) {
      return errorResponse(res, 400, "Invalid request type");
    }

    const companyId = resolveScopedCompanyId(req);

    const result = await getAllRequests({
      ...(page !== undefined && { page }),
      ...(limit !== undefined && { limit }),
      ...(search && { search }),
      ...(status && { status }),
      ...(type && { type }),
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
      "Requests retrieved successfully",
      serializeBigInt(result.requests),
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
    }

    console.error("Get requests error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function show(req: Request, res: Response) {
  try {
    const id = parseId(req.params.id);

    const request = await getRequestById(id);

    if (!request) {
      return errorResponse(res, 404, "Request not found");
    }

    return successResponse(
      res,
      200,
      "Request retrieved successfully",
      serializeBigInt(request)
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid request ID");
    }

    console.error("Get request error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function myRequests(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const requests = await getRequestsByEmployee(BigInt(employeeId));

    return successResponse(
      res,
      200,
      "Employee requests retrieved successfully",
      serializeBigInt(requests)
    );
  } catch (error) {
    console.error("Get employee requests error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function store(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    if (!req.body || Object.keys(req.body).length === 0) {
      return errorResponse(res, 400, "Request body is required");
    }

    const { type, startDate, endDate, reason } = req.body;

    if (!type || !startDate || !endDate || !reason) {
      return errorResponse(
        res,
        400,
        "type, startDate, endDate and reason are required"
      );
    }

    const allowedTypes = ["leave", "permission", "attendance_correction"];

    if (!allowedTypes.includes(type)) {
      return errorResponse(res, 400, "Invalid request type");
    }

    const parsedStartDate = new Date(startDate);

    const parsedEndDate = new Date(endDate);

    if (
      Number.isNaN(parsedStartDate.getTime()) ||
      Number.isNaN(parsedEndDate.getTime())
    ) {
      return errorResponse(res, 400, "Invalid request date");
    }

    if (parsedEndDate.getTime() < parsedStartDate.getTime()) {
      return errorResponse(res, 400, "endDate cannot be earlier than startDate");
    }

    const request = await createRequest({
      employeeId: BigInt(employeeId),

      type,

      startDate: parsedStartDate,

      endDate: parsedEndDate,

      reason,
    });

    return successResponse(
      res,
      201,
      "Request submitted successfully",
      serializeBigInt(request)
    );
  } catch (error) {
    if (isPrismaKnownError(error)) {
      if (error.code === "P2003") {
        return errorResponse(res, 400, "Invalid employee reference");
      }
    }

    console.error("Create request error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function review(req: AuthRequest, res: Response) {
  try {
    const id = parseId(req.params.id);

    const reviewerId = req.user?.userId;

    if (!reviewerId) {
      return errorResponse(res, 401, "Unauthorized");
    }

    if (!req.body || Object.keys(req.body).length === 0) {
      return errorResponse(res, 400, "Request body is required");
    }

    const { status, reviewNote } = req.body;

    const allowedStatuses = ["approved", "rejected"];

    if (!status || !allowedStatuses.includes(status)) {
      return errorResponse(res, 400, "Status must be approved or rejected");
    }

    const existingRequest = await getRequestById(id);

    if (!existingRequest) {
      return errorResponse(res, 404, "Request not found");
    }

    if (existingRequest.status !== "pending") {
      return errorResponse(res, 409, "Request has already been reviewed");
    }

    const updatedRequest = await reviewRequest(id, {
      reviewedBy: BigInt(reviewerId),

      status,

      reviewedAt: new Date(),

      ...(reviewNote !== undefined && {
        reviewNote,
      }),
    });

    const notificationTitle =
      status === "approved" ? "Request Approved" : "Request Rejected";

    const notificationMessage =
      status === "approved"
        ? `Your ${existingRequest.type} request has been approved.`
        : `Your ${existingRequest.type} request has been rejected.`;

    await createNotification({
      employeeId: existingRequest.employeeId,

      title: notificationTitle,

      message: notificationMessage,

      type: "request_review",
    });

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),
      action: status === "approved" ? "request.approved" : "request.rejected",
      entityType: "request",
      entityId: id.toString(),
      description: `${status === "approved" ? "Approved" : "Rejected"} ${existingRequest.type} request`,
      metadata: {
        requestType: existingRequest.type,
        employeeId: existingRequest.employeeId.toString(),
        status,
      },
      ...getAuditContext(req),
    });

    return successResponse(
      res,
      200,
      `Request ${status} successfully`,
      serializeBigInt(updatedRequest)
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid request ID");
    }

    if (isPrismaKnownError(error)) {
      if (error.code === "P2025") {
        return errorResponse(res, 404, "Request not found");
      }
    }

    console.error("Review request error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function addAttachment(req: AuthRequest, res: Response) {
  try {
    const employeeId = req.user?.employeeId;

    if (!employeeId) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 403, "This user is not linked to an employee");
    }

    const requestId = parseId(req.params.id);
    const request = await getRequestById(requestId);

    if (!request) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 404, "Request not found");
    }

    if (request.employeeId !== BigInt(employeeId)) {
      await removeUploadedFileSafely(req.file?.path);
      return errorResponse(res, 403, "You cannot add attachments to this request");
    }

    if (!req.file) {
      return errorResponse(res, 400, "Attachment file is required");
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
        "Uploaded file content does not match allowed file types (PDF, JPG, PNG)"
      );
    }

    const fileUrl = `/uploads/${req.file.filename}`;

    const attachment = await createRequestAttachment({
      requestId,
      fileName: req.file.originalname,
      fileUrl,
      fileType: req.file.mimetype,
      fileSize: BigInt(req.file.size),
    });

    return successResponse(
      res,
      201,
      "Attachment uploaded successfully",
      serializeBigInt(attachment)
    );
  } catch (error) {
    await removeUploadedFileSafely(req.file?.path);

    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid request ID");
    }

    console.error("Upload attachment error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function attachments(req: AuthRequest, res: Response) {
  try {
    const id = parseId(req.params.id);

    const request = await getRequestById(id);

    if (!request) {
      return errorResponse(res, 404, "Request not found");
    }

    const permissions = req.user?.permissions ?? [];

    const employeeId = req.user?.employeeId;

    const canViewAll = permissions.includes("requests.view");

    const isOwner =
      employeeId !== null &&
      employeeId !== undefined &&
      request.employeeId === BigInt(employeeId);

    if (!canViewAll && !isOwner) {
      return errorResponse(
        res,
        403,
        "You do not have permission to view these attachments"
      );
    }

    const data = await getAttachmentsByRequest(id);

    return successResponse(
      res,
      200,
      "Request attachments retrieved successfully",
      serializeBigInt(data)
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid request ID");
    }

    console.error("Get request attachments error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function downloadAttachment(req: AuthRequest, res: Response) {
  try {
    const requestId = parseId(req.params.id);
    const attachmentId = parseId(req.params.attachmentId);

    const request = await getRequestById(requestId);
    if (!request) {
      return errorResponse(res, 404, "Request not found");
    }

    const permissions = req.user?.permissions ?? [];
    const employeeId = req.user?.employeeId;

    const canViewAll = permissions.includes("requests.view");

    const isOwner =
      employeeId !== null &&
      employeeId !== undefined &&
      request.employeeId === BigInt(employeeId);

    if (!canViewAll && !isOwner) {
      return errorResponse(
        res,
        403,
        "You do not have permission to view this attachment"
      );
    }

    const attachment = await getRequestAttachmentById(attachmentId);
    if (!attachment || attachment.requestId !== requestId) {
      return errorResponse(res, 404, "Attachment not found");
    }

    const safeDiskFileName = path.basename(attachment.fileUrl);
    const resolvedPath = path.resolve(uploadDirectory, safeDiskFileName);
    const resolvedUploadDir = path.resolve(uploadDirectory);

    if (
      !resolvedPath.startsWith(resolvedUploadDir + path.sep) ||
      !fs.existsSync(resolvedPath)
    ) {
      return errorResponse(res, 404, "Attachment file is missing on server");
    }

    const sanitizedDownloadName = attachment.fileName.replace(/["\r\n\\]/g, "_");

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", attachment.fileType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${sanitizedDownloadName}"`);

    return res.sendFile(resolvedPath);
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ID") {
      return errorResponse(res, 400, "Invalid ID parameter");
    }

    console.error("Download attachment error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}
