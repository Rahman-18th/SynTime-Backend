import type { Request, Response } from "express";

import { getAuditLogs } from "../services/audit-log.service.js";

import { errorResponse, successResponse } from "../utils/api-response.js";
import { parseIsoDateOnly, parsePositiveInteger } from "../utils/request-parsers.js";

function parseDate(value: unknown): Date | undefined {
  return parseIsoDateOnly(value, "INVALID_DATE");
}

export async function index(req: Request, res: Response) {
  try {
    const page = parsePositiveInteger(req.query.page, "page");

    const limit = parsePositiveInteger(req.query.limit, "limit");

    if (limit !== undefined && limit > 100) {
      return errorResponse(res, 400, "Limit cannot exceed 100");
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : undefined;

    const action =
      typeof req.query.action === "string" ? req.query.action.trim() : undefined;

    const entityType =
      typeof req.query.entityType === "string"
        ? req.query.entityType.trim()
        : undefined;

    const dateFrom = parseDate(req.query.dateFrom);

    const dateToRaw = parseDate(req.query.dateTo);

    const dateTo = dateToRaw
      ? new Date(dateToRaw.getTime() + 24 * 60 * 60 * 1000)
      : undefined;

    const result = await getAuditLogs({
      ...(page !== undefined && {
        page,
      }),

      ...(limit !== undefined && {
        limit,
      }),

      ...(search && {
        search,
      }),

      ...(action && {
        action,
      }),

      ...(entityType && {
        entityType,
      }),

      ...(dateFrom && {
        dateFrom,
      }),

      ...(dateTo && {
        dateTo,
      }),
    });

    const totalPages = result.paginationEnabled
      ? Math.ceil(result.total / result.limit)
      : result.total > 0
        ? 1
        : 0;

    return successResponse(
      res,
      200,
      "Audit logs retrieved successfully",
      result.items,
      {
        page: result.paginationEnabled ? result.page : 1,

        limit: result.paginationEnabled ? result.limit : result.total,

        total: result.total,

        totalPages,

        hasNextPage: result.paginationEnabled && result.page < totalPages,

        hasPreviousPage: result.paginationEnabled && result.page > 1,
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

      if (error.message === "INVALID_DATE") {
        return errorResponse(res, 400, "Invalid date. Use YYYY-MM-DD.");
      }
    }

    console.error("Get audit logs error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}
