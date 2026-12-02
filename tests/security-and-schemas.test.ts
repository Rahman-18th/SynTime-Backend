import fs from "fs";
import os from "os";
import path from "path";
import type { NextFunction, Response } from "express";
import { describe, expect, it, vi } from "vitest";

import type { AuthRequest } from "../src/middleware/auth.middleware.js";
import { authorizePermission } from "../src/middleware/permission.middleware.js";
import { verifyUploadedFileSignature } from "../src/middleware/upload.middleware.js";
import {
  announcementCreateSchema,
  loginSchema,
  payslipCreateSchema,
  requestReviewSchema,
} from "../src/schemas/api.schemas.js";
import { parseId, resolveScopedCompanyId } from "../src/utils/request-parsers.js";

describe("API Zod validation schemas", () => {
  it("validates login payload and trims email", () => {
    const parsed = loginSchema.safeParse({
      email: "  admin@syntime.local ",
      password: "Password123!",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.email).toBe("admin@syntime.local");
    }
  });

  it("rejects invalid payslip period", () => {
    const parsed = payslipCreateSchema.safeParse({
      employeeId: "1",
      periodMonth: 13,
      periodYear: 2026,
      basicSalary: 5000000,
      totalIncome: 5500000,
      totalDeduction: 100000,
    });
    expect(parsed.success).toBe(false);
  });

  it("validates request review status", () => {
    expect(
      requestReviewSchema.safeParse({ status: "approved" }).success
    ).toBe(true);
    expect(
      requestReviewSchema.safeParse({ status: "pending" }).success
    ).toBe(false);
  });

  it("defaults announcement priority and publication", () => {
    const parsed = announcementCreateSchema.parse({
      title: "Holiday Notice",
      message: "Office closed on Friday",
    });
    expect(parsed.priority).toBe("normal");
    expect(parsed.isPublished).toBe(false);
  });
});

describe("File signature verification", () => {
  it("accepts valid PDF magic bytes and rejects spoofed HTML", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "syntime-test-"));
    const validPdf = path.join(tmpDir, "valid.pdf");
    const spoofedPdf = path.join(tmpDir, "spoofed.pdf");

    await fs.promises.writeFile(validPdf, Buffer.from("%PDF-1.4\n..."));
    await fs.promises.writeFile(spoofedPdf, Buffer.from("<html><script>alert(1)</script></html>"));

    try {
      expect(await verifyUploadedFileSignature(validPdf, "application/pdf")).toBe(true);
      expect(await verifyUploadedFileSignature(spoofedPdf, "application/pdf")).toBe(false);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("accepts valid PNG magic bytes", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "syntime-png-"));
    const validPng = path.join(tmpDir, "valid.png");
    await fs.promises.writeFile(
      validPng,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    );

    try {
      expect(await verifyUploadedFileSignature(validPng, "image/png")).toBe(true);
      expect(await verifyUploadedFileSignature(validPng, "image/jpeg")).toBe(false);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("RBAC permission middleware & company scoping", () => {
  it("allows request when user holds at least one required permission", () => {
    const middleware = authorizePermission("employees.view", "master_data.view");
    const req = {
      user: {
        userId: "1",
        employeeId: null,
        companyId: null,
        email: "hr@syntime.local",
        roles: ["hr"],
        permissions: ["employees.view"],
        employee: null,
      },
    } as unknown as AuthRequest;

    const jsonMock = vi.fn();
    const res = {
      status: vi.fn(() => ({ json: jsonMock })),
    } as unknown as Response;
    const next = vi.fn() as unknown as NextFunction;

    middleware(req, res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("blocks request with 403 when permission is missing", () => {
    const middleware = authorizePermission("rbac.manage");
    const req = {
      user: {
        userId: "2",
        employeeId: "5",
        companyId: "1",
        email: "viewer@syntime.local",
        roles: ["viewer"],
        permissions: ["dashboard.view"],
        employee: null,
      },
    } as unknown as AuthRequest;

    const jsonMock = vi.fn();
    const statusMock = vi.fn(() => ({ json: jsonMock }));
    const res = { status: statusMock } as unknown as Response;
    const next = vi.fn() as unknown as NextFunction;

    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusMock).toHaveBeenCalledWith(403);
  });

  it("enforces company scoping for non-admin roles", () => {
    const req = {
      user: {
        userId: "3",
        employeeId: "10",
        companyId: "2",
        email: "hr@company2.local",
        roles: ["hr"],
        permissions: ["employees.view"],
        employee: null,
      },
      query: { companyId: "1" },
    } as unknown as AuthRequest;

    expect(resolveScopedCompanyId(req)).toBe(2n);
    expect(() => parseId("-5")).toThrow("INVALID_ID");
    expect(parseId("42")).toBe(42n);
  });
});
