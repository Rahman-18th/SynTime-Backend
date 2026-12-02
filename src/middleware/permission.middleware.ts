import type { NextFunction, Response } from "express";
import type { AuthRequest } from "./auth.middleware.js";

export function authorizePermission(...requiredPermissions: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user?.userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication is required",
      });
    }

    const userPermissions = new Set(req.user.permissions ?? []);
    const hasPermission = requiredPermissions.some((permission) =>
      userPermissions.has(permission)
    );

    if (!hasPermission) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource",
      });
    }

    next();
  };
}
