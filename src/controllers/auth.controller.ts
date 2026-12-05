import type { Request, Response } from "express";

import type { AuthRequest } from "../middleware/auth.middleware.js";
import {
  changeUserPassword,
  loginUser,
  requestPasswordResetOtp,
  resetPasswordWithToken,
  verifyPasswordResetOtp,
} from "../services/auth.service.js";

import { errorResponse, successResponse } from "../utils/api-response.js";
import { writeAuditLog } from "../utils/audit.js";
import { getAuditContext } from "../utils/audit-context.js";

export async function login(req: Request, res: Response) {
  try {
    const { email, password } = req.body ?? {};

    if (typeof email !== "string" || typeof password !== "string") {
      return errorResponse(res, 400, "Email and password are required");
    }

    const normalizedEmail = email.trim();

    if (!normalizedEmail || !password) {
      return errorResponse(res, 400, "Email and password are required");
    }

    /*
    |--------------------------------------------------------------------------
    | Basic size protection
    |--------------------------------------------------------------------------
    */

    if (normalizedEmail.length > 254) {
      return errorResponse(res, 400, "Invalid email");
    }

    if (password.length > 128) {
      return errorResponse(res, 400, "Invalid password");
    }

    const result = await loginUser(normalizedEmail, password);

    return successResponse(res, 200, "Login successful", result);
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INVALID_CREDENTIALS") {
        return errorResponse(res, 401, "Invalid email or password");
      }

      if (error.message === "ACCOUNT_INACTIVE") {
        return errorResponse(res, 403, "Account is inactive");
      }

      if (error.message === "EMPLOYEE_INACTIVE") {
        return errorResponse(res, 403, "Employee account is inactive");
      }

      if (error.message === "JWT_SECRET_NOT_CONFIGURED") {
        console.error("JWT_SECRET is not configured");

        return errorResponse(res, 500, "Internal server error");
      }
    }

    console.error("Login error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

export async function changePassword(req: AuthRequest, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return errorResponse(res, 401, "Unauthorized");
    }

    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };

    await changeUserPassword(BigInt(userId), currentPassword, newPassword);

    await writeAuditLog({
      actorUserId: BigInt(userId),
      action: "auth.password_changed",
      entityType: "user",
      entityId: userId,
      description: "User changed account password",
      ...getAuditContext(req),
    });

    return successResponse(res, 200, "Password changed successfully");
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INVALID_CURRENT_PASSWORD") {
        return errorResponse(res, 400, "Current password is incorrect");
      }

      if (error.message === "SAME_PASSWORD") {
        return errorResponse(
          res,
          400,
          "New password must be different from current password"
        );
      }

      if (error.message === "ACCOUNT_INACTIVE" || error.message === "EMPLOYEE_INACTIVE") {
        return errorResponse(res, 403, "Account is inactive");
      }

      if (error.message === "USER_NOT_FOUND") {
        return errorResponse(res, 404, "User not found");
      }
    }

    console.error("Change password error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}

export async function forgotPassword(req: Request, res: Response) {
  try {
    const { email } = req.body as { email: string };
    await requestPasswordResetOtp(email);

    return successResponse(
      res,
      200,
      "If an active account exists for this email, a 6-digit verification code has been sent."
    );
  } catch (error) {
    if (error instanceof Error && error.message === "SMTP_NOT_CONFIGURED") {
      console.error("SMTP is not configured in production for password reset OTP");
      return errorResponse(res, 503, "Email delivery service is unavailable");
    }

    console.error("Forgot password error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}

export async function verifyOtp(req: Request, res: Response) {
  try {
    const { email, otp } = req.body as { email: string; otp: string };
    const result = await verifyPasswordResetOtp(email, otp);

    return successResponse(res, 200, "Verification code verified", result);
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_OR_EXPIRED_OTP") {
      return errorResponse(res, 400, "Invalid or expired verification code");
    }

    console.error("Verify OTP error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}

export async function resetPassword(req: Request, res: Response) {
  try {
    const { resetToken, newPassword } = req.body as {
      resetToken: string;
      newPassword: string;
    };

    const result = await resetPasswordWithToken(resetToken, newPassword);

    await writeAuditLog({
      actorUserId: BigInt(result.userId),
      action: "auth.password_reset_completed",
      entityType: "user",
      entityId: result.userId,
      description: "User completed password reset via OTP",
      ...getAuditContext(req),
    });

    return successResponse(res, 200, "Password updated successfully");
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INVALID_OR_EXPIRED_RESET_TOKEN") {
        return errorResponse(res, 400, "Reset session has expired. Please try again.");
      }

      if (error.message === "SAME_PASSWORD") {
        return errorResponse(
          res,
          400,
          "New password must be different from your current password"
        );
      }
    }

    console.error("Reset password error:", error);
    return errorResponse(res, 500, "Internal server error");
  }
}
