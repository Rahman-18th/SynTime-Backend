import { Router } from "express";
import { index, publicIndex, update } from "../controllers/setting.controller.js";
import { authenticateToken } from "../middleware/auth.middleware.js";
import { authorizePermission } from "../middleware/permission.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { settingsUpdateSchema } from "../schemas/api.schemas.js";

const router = Router();

router.get("/public", publicIndex);

router.use(authenticateToken);

router.get("/", index);

router.put(
  "/",
  authorizePermission("settings.update"),
  validateBody(settingsUpdateSchema),
  update
);

export default router;
