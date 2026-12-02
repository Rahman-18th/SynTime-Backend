import { Router } from "express";

import { index, show, store, update } from "../controllers/department.controller.js";

import { authenticateToken } from "../middleware/auth.middleware.js";

import { authorizePermission } from "../middleware/permission.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import {
  departmentCreateSchema,
  departmentUpdateSchema,
} from "../schemas/api.schemas.js";

const router = Router();

router.use(authenticateToken);

router.get(
  "/",
  authorizePermission(
    "master_data.view",
    "employees.view",
    "employees.create",
    "employees.update"
  ),
  index
);

router.get("/:id", authorizePermission("master_data.view"), show);

router.post(
  "/",
  authorizePermission("master_data.create"),
  validateBody(departmentCreateSchema),
  store
);

router.put(
  "/:id",
  authorizePermission("master_data.update"),
  validateBody(departmentUpdateSchema),
  update
);

export default router;
