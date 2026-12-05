import type { Response } from "express";

import type { AuthRequest } from "../middleware/auth.middleware.js";

import {
  createEmployee,
  getAllEmployees,
  getEmployeeById,
  resetEmployeeDevice,
  updateEmployee,
  updateEmployeeStatus,
} from "../services/employee.service.js";

import { isPrismaKnownError } from "../utils/prisma-error.js";

import { writeAuditLog } from "../utils/audit.js";

import { getAuditContext } from "../utils/audit-context.js";

import {
  errorResponse,
  serializeValue as serializeBigInt,
  successResponse,
} from "../utils/api-response.js";
import {
  parseId,
  parsePositiveInteger,
  resolveScopedCompanyId,
} from "../utils/request-parsers.js";

function parseEmployeeId(id: string | string[] | undefined): bigint {
  try {
    return parseId(id);
  } catch {
    throw new Error("INVALID_EMPLOYEE_ID");
  }
}

function handleInvalidEmployeeId(error: unknown, res: Response) {
  if (error instanceof Error && error.message === "INVALID_EMPLOYEE_ID") {
    errorResponse(res, 400, "Invalid employee ID");

    return true;
  }

  return false;
}

function parseDepartmentId(value: unknown): bigint | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new Error("INVALID_DEPARTMENT_ID");
  }

  try {
    return BigInt(value);
  } catch {
    throw new Error("INVALID_DEPARTMENT_ID");
  }
}

/*
|--------------------------------------------------------------------------
| GET /api/employees
|--------------------------------------------------------------------------
*/

export async function index(req: AuthRequest, res: Response) {
  try {
    const page = parsePositiveInteger(req.query.page, "page");
    const limit = parsePositiveInteger(req.query.limit, "limit");

    if (limit !== undefined && limit > 100) {
      return errorResponse(res, 400, "Limit cannot exceed 100");
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : undefined;

    const status = typeof req.query.status === "string" ? req.query.status : undefined;

    if (status && !["active", "inactive"].includes(status)) {
      return errorResponse(
        res,
        400,
        "Invalid employee status. Use active or inactive."
      );
    }

    const departmentId = parseDepartmentId(req.query.departmentId);
    const companyId = resolveScopedCompanyId(req);

    const result = await getAllEmployees({
      ...(page !== undefined && { page }),
      ...(limit !== undefined && { limit }),
      ...(search && { search }),
      ...(status && { status }),
      ...(departmentId !== undefined && { departmentId }),
      ...(companyId !== undefined && { companyId }),
    });

    const totalPages = result.paginationEnabled
      ? Math.ceil(result.total / result.limit)
      : result.total > 0
        ? 1
        : 0;

    const meta = {
      page: result.paginationEnabled ? result.page : 1,
      limit: result.paginationEnabled ? result.limit : result.total,
      total: result.total,
      totalPages,
      hasNextPage: result.paginationEnabled && result.page < totalPages,
      hasPreviousPage: result.paginationEnabled && result.page > 1,
      summary: result.summary,
    };

    return successResponse(
      res,
      200,
      "Employees retrieved successfully",
      result.employees,
      meta
    );
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INVALID_PAGE") {
        return errorResponse(res, 400, "Page must be a positive integer");
      }

      if (error.message === "INVALID_LIMIT") {
        return errorResponse(res, 400, "Limit must be a positive integer");
      }

      if (error.message === "INVALID_DEPARTMENT_ID") {
        return errorResponse(res, 400, "Invalid department ID");
      }
    }

    console.error("Get employees error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| GET /api/employees/:id
|--------------------------------------------------------------------------
*/

export async function show(req: AuthRequest, res: Response) {
  try {
    const id = parseEmployeeId(req.params.id);
    const companyId = resolveScopedCompanyId(req);

    const employee = await getEmployeeById(id);

    if (
      !employee ||
      (companyId !== undefined && employee.companyId !== companyId)
    ) {
      return errorResponse(res, 404, "Employee not found");
    }

    return successResponse(
      res,
      200,
      "Employee retrieved successfully",
      serializeBigInt(employee)
    );
  } catch (error) {
    if (handleInvalidEmployeeId(error, res)) {
      return;
    }

    console.error("Get employee error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| POST /api/employees
|--------------------------------------------------------------------------
*/

export async function store(req: AuthRequest, res: Response) {
  try {
    if (!req.body || Object.keys(req.body).length === 0) {
      return errorResponse(res, 400, "Request body is required");
    }

    const {
      companyId,
      departmentId,
      officeId,
      employeeNumber,
      firstName,
      lastName,
      email,
      phone,
      position,
      workType,
      joinDate,
    } = req.body;

    if (
      !companyId ||
      !departmentId ||
      !officeId ||
      !employeeNumber ||
      !firstName ||
      !email
    ) {
      return errorResponse(res, 400, "Required employee fields are missing");
    }

    const employeeData = {
      companyId: BigInt(companyId),

      departmentId: BigInt(departmentId),

      officeId: BigInt(officeId),

      employeeNumber,
      firstName,
      email,

      ...(lastName !== undefined && {
        lastName,
      }),

      ...(phone !== undefined && {
        phone,
      }),

      ...(position !== undefined && {
        position,
      }),

      ...(workType !== undefined && {
        workType,
      }),

      ...(joinDate !== undefined && {
        joinDate: new Date(joinDate),
      }),
    };

    const employee = await createEmployee(employeeData);

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),

      action: "employee.created",

      entityType: "employee",

      entityId: employee.id.toString(),

      description: `Created employee ${firstName}`,

      metadata: {
        employeeNumber,
        email,
      },

      ...getAuditContext(req),
    });

    return successResponse(
      res,
      201,
      "Employee created successfully",
      serializeBigInt(employee)
    );
  } catch (error) {
    if (isPrismaKnownError(error)) {
      if (error.code === "P2002") {
        return errorResponse(res, 409, "Employee number or email already exists");
      }

      if (error.code === "P2003") {
        return errorResponse(
          res,
          400,
          "Invalid company, department, or office reference"
        );
      }
    }

    console.error("Create employee error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| PUT /api/employees/:id
|--------------------------------------------------------------------------
*/

export async function update(req: AuthRequest, res: Response) {
  try {
    const id = parseEmployeeId(req.params.id);
    const companyId = resolveScopedCompanyId(req);

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Request body is required",
      });
    }

    const {
      departmentId,
      officeId,
      firstName,
      lastName,
      email,
      phone,
      position,
      workType,
      joinDate,
    } = req.body;

    const employeeData = {
      ...(departmentId !== undefined && {
        departmentId: BigInt(departmentId),
      }),

      ...(officeId !== undefined && {
        officeId: BigInt(officeId),
      }),

      ...(firstName !== undefined && {
        firstName,
      }),

      ...(lastName !== undefined && {
        lastName,
      }),

      ...(email !== undefined && {
        email,
      }),

      ...(phone !== undefined && {
        phone,
      }),

      ...(position !== undefined && {
        position,
      }),

      ...(workType !== undefined && {
        workType,
      }),

      ...(joinDate !== undefined && {
        joinDate: new Date(joinDate),
      }),
    };

    if (Object.keys(employeeData).length === 0) {
      return errorResponse(res, 400, "No fields provided for update");
    }

    if (companyId !== undefined) {
      const existingEmployee = await getEmployeeById(id);

      if (!existingEmployee || existingEmployee.companyId !== companyId) {
        return errorResponse(res, 404, "Employee not found");
      }
    }

    const employee = await updateEmployee(id, employeeData);

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),
      action: "employee.updated",
      entityType: "employee",
      entityId: employee.id.toString(),
      description: `Updated employee ${employee.firstName}`,
      metadata: {
        updatedFields: Object.keys(employeeData),
      },
      ...getAuditContext(req),
    });

    return successResponse(
      res,
      200,
      "Employee updated successfully",
      serializeBigInt(employee)
    );
  } catch (error) {
    if (handleInvalidEmployeeId(error, res)) {
      return;
    }

    if (isPrismaKnownError(error)) {
      if (error.code === "P2002") {
        return errorResponse(res, 409, "Employee number or email already exists");
      }

      if (error.code === "P2003") {
        return errorResponse(res, 400, "Invalid department or office reference");
      }

      if (error.code === "P2025") {
        return errorResponse(res, 404, "Employee not found");
      }

      console.error("Update employee error:", error);

      return errorResponse(res, 500, "Internal server error");
    }
  }
}

/*
|--------------------------------------------------------------------------
| PATCH /api/employees/:id/status
|--------------------------------------------------------------------------
*/

export async function updateStatus(req: AuthRequest, res: Response) {
  try {
    const id = parseEmployeeId(req.params.id);
    const companyId = resolveScopedCompanyId(req);

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Request body is required",
      });
    }

    const { status } = req.body;

    if (!status) {
      return errorResponse(res, 400, "Status is required");
    }

    const allowedStatuses = ["active", "inactive"];

    if (!allowedStatuses.includes(status)) {
      return errorResponse(
        res,
        400,
        "Invalid employee status. Use active or inactive."
      );
    }

    if (companyId !== undefined) {
      const existingEmployee = await getEmployeeById(id);

      if (!existingEmployee || existingEmployee.companyId !== companyId) {
        return errorResponse(res, 404, "Employee not found");
      }
    }

    const employee = await updateEmployeeStatus(id, status);

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),
      action: "employee.status_changed",
      entityType: "employee",
      entityId: employee.id.toString(),
      description: `Changed employee status to ${status}`,
      metadata: { status },
      ...getAuditContext(req),
    });

    return successResponse(
      res,
      200,
      "Employee status updated successfully",
      serializeBigInt(employee)
    );
  } catch (error) {
    if (isPrismaKnownError(error)) {
      if (error.code === "P2025") {
        return errorResponse(res, 404, "Employee not found");
      }
    }

    console.error("Update employee status error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}

/*
|--------------------------------------------------------------------------
| PATCH /api/employees/:id/reset-device
|--------------------------------------------------------------------------
*/

export async function resetDevice(req: AuthRequest, res: Response) {
  try {
    const id = parseEmployeeId(req.params.id);
    const companyId = resolveScopedCompanyId(req);

    const existingEmployee = await getEmployeeById(id);

    if (
      !existingEmployee ||
      (companyId !== undefined && existingEmployee.companyId !== companyId)
    ) {
      return errorResponse(res, 404, "Employee not found");
    }

    const employee = await resetEmployeeDevice(id);

    await writeAuditLog({
      ...(req.user?.userId && {
        actorUserId: BigInt(req.user.userId),
      }),
      action: "employee.device_reset",
      entityType: "employee",
      entityId: employee.id.toString(),
      description: `Reset registered device for employee ${employee.firstName}`,
      metadata: {
        previousDeviceId: existingEmployee.registeredDeviceId ?? null,
      },
      ...getAuditContext(req),
    });

    return successResponse(
      res,
      200,
      "Registered device reset successfully",
      serializeBigInt(employee)
    );
  } catch (error) {
    if (handleInvalidEmployeeId(error, res)) {
      return;
    }

    if (isPrismaKnownError(error) && error.code === "P2025") {
      return errorResponse(res, 404, "Employee not found");
    }

    console.error("Reset employee device error:", error);

    return errorResponse(res, 500, "Internal server error");
  }
}
