import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { errorResponse } from "../utils/api-response.js";

export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(req.body);

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldPath = firstIssue?.path.length ? `${firstIssue.path.join(".")}: ` : "";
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

    req.body = parsed.data;
    next();
  };
}
