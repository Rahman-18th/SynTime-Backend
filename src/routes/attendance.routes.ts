import { Router } from "express";

import { authenticateToken } from "../middleware/auth.middleware.js";

import { authorizeRoles } from "../middleware/role.middleware.js";

import { authorizePermission } from "../middleware/permission.middleware.js";
import { uploadAttendanceSelfie } from "../middleware/upload.middleware.js";

import {
  index,
  show,
  showBySchedule,
  getAttendancePhoto,
  getClockStatus,
  clockIn,
  clockOut,
  getMyAttendanceHistory,
} from "../controllers/attendance.controller.js";

const router = Router();

router.use(authenticateToken);

// =========================
// EMPLOYEE
// =========================

router.get("/clock-status", authorizeRoles("employee"), getClockStatus);

router.get("/my", authorizeRoles("employee"), getMyAttendanceHistory);

router.post(
  "/clock-in",
  authorizeRoles("employee"),
  uploadAttendanceSelfie.single("selfie"),
  clockIn
);

router.patch(
  "/clock-out",
  authorizeRoles("employee"),
  uploadAttendanceSelfie.single("selfie"),
  clockOut
);

// =========================
// ADMIN / HR
// =========================

router.get("/", authorizePermission("attendance.view"), index);

router.get(
  "/schedule/:scheduleId",
  authorizePermission("attendance.view"),
  showBySchedule
);

router.get(
  "/:id/photo/:type",
  authorizePermission("attendance.view"),
  getAttendancePhoto
);

// WAJIB PALING BAWAH
router.get("/:id", authorizePermission("attendance.view"), show);

export default router;
