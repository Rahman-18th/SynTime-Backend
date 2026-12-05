import { Router } from "express";

import { authenticateToken } from "../middleware/auth.middleware.js";
import { uploadProfileAvatar } from "../middleware/upload.middleware.js";

import {
  deleteMyAvatar,
  getMyAvatar,
  myProfile,
  updateMyProfile,
  uploadMyAvatar,
} from "../controllers/profile.controller.js";

const router = Router();

router.get("/me", authenticateToken, myProfile);

router.patch("/me", authenticateToken, updateMyProfile);

router.get("/me/avatar", authenticateToken, getMyAvatar);

router.post(
  "/me/avatar",
  authenticateToken,
  uploadProfileAvatar.single("avatar"),
  uploadMyAvatar
);

router.delete("/me/avatar", authenticateToken, deleteMyAvatar);

export default router;
