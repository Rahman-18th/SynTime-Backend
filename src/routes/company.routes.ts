import { Router } from "express";

import { index, show, store, update } from "../controllers/company.controller.js";

import { authenticateToken } from "../middleware/auth.middleware.js";

import { authorizePermission } from "../middleware/permission.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { companyCreateSchema, companyUpdateSchema } from "../schemas/api.schemas.js";

const router = Router();

router.use(authenticateToken);

router.get(
  "/",
  authorizePermission(
    "master_data.view",
    "employees.create",
    "employees.update",
    "settings.view"
  ),
  index
);

router.get("/:id", authorizePermission("master_data.view"), show);

router.post(
  "/",
  authorizePermission("master_data.create"),
  validateBody(companyCreateSchema),
  store
);

router.put(
  "/:id",
  authorizePermission("master_data.update"),
  validateBody(companyUpdateSchema),
  update
);

export default router;
