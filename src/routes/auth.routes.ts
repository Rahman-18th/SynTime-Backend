import { Router } from "express";
import { login } from "../controllers/auth.controller.js";
import { authenticateToken, type AuthRequest } from "../middleware/auth.middleware.js";
import { loginRateLimiter } from "../middleware/rate-limit.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { loginSchema } from "../schemas/api.schemas.js";

const router = Router();

router.post("/login", loginRateLimiter, validateBody(loginSchema), login);

router.get("/me", authenticateToken, (req: AuthRequest, res) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized",
    });
  }

  return res.status(200).json({
    success: true,
    message: "Token is valid",
    data: {
      user: {
        id: req.user.userId,
        employeeId: req.user.employeeId,
        companyId: req.user.companyId,
        email: req.user.email,
        roles: req.user.roles,
        permissions: req.user.permissions,
        employee: req.user.employee,
      },
    },
  });
});

export default router;
