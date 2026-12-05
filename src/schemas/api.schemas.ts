import { z } from "zod";

const numericIdString = z
  .union([z.string(), z.number()])
  .transform((val) => String(val).trim())
  .refine((val) => /^\d+$/.test(val) && BigInt(val) > 0n, {
    message: "Must be a valid positive ID",
  });

export const loginSchema = z.object({
  email: z
    .string({ error: "Email is required" })
    .trim()
    .min(1, "Email is required")
    .max(254, "Invalid email")
    .email("Invalid email format"),
  password: z
    .string({ error: "Password is required" })
    .min(1, "Password is required")
    .max(128, "Invalid password"),
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string({ error: "Current password is required" })
    .min(1, "Current password is required")
    .max(128, "Invalid password"),
  newPassword: z
    .string({ error: "New password is required" })
    .min(8, "New password must be at least 8 characters")
    .max(128, "New password must not exceed 128 characters"),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string({ error: "Email is required" })
    .trim()
    .min(1, "Email is required")
    .max(254, "Invalid email")
    .email("Invalid email format"),
});

export const verifyOtpSchema = z.object({
  email: z
    .string({ error: "Email is required" })
    .trim()
    .min(1, "Email is required")
    .max(254, "Invalid email")
    .email("Invalid email format"),
  otp: z
    .string({ error: "Verification code is required" })
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

export const resetPasswordSchema = z.object({
  resetToken: z
    .string({ error: "Reset token is required" })
    .trim()
    .min(1, "Reset token is required"),
  newPassword: z
    .string({ error: "New password is required" })
    .min(8, "New password must be at least 8 characters")
    .max(128, "New password must not exceed 128 characters"),
});

export const companyCreateSchema = z.object({
  name: z
    .string({ error: "Company name is required" })
    .trim()
    .min(1, "Company name is required")
    .max(150),
  address: z.string().trim().max(500).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z
    .string()
    .trim()
    .email("Invalid company email")
    .optional()
    .nullable()
    .or(z.literal("")),
});

export const companyUpdateSchema = companyCreateSchema
  .partial()
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one field must be provided for update",
  });

export const departmentCreateSchema = z.object({
  companyId: numericIdString,
  name: z
    .string({ error: "Department name is required" })
    .trim()
    .min(1, "Department name is required")
    .max(150),
  description: z.string().trim().max(500).optional().nullable(),
});

export const departmentUpdateSchema = z
  .object({
    companyId: numericIdString.optional(),
    name: z.string().trim().min(1).max(150).optional(),
    description: z.string().trim().max(500).optional().nullable(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one field must be provided for update",
  });

export const announcementCreateSchema = z.object({
  title: z
    .string({ error: "Title is required" })
    .trim()
    .min(1, "Title is required")
    .max(200),
  message: z
    .string({ error: "Message is required" })
    .trim()
    .min(1, "Message is required")
    .max(5000),
  priority: z.enum(["normal", "important", "urgent"]).default("normal"),
  isPublished: z.boolean().default(false),
});

export const announcementUpdateSchema = announcementCreateSchema
  .partial()
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one field must be provided for update",
  });

export const requestCreateSchema = z.object({
  type: z.enum(["leave", "permission", "attendance_correction"], {
    error: "Invalid request type",
  }),
  startDate: z.string().trim().min(1, "startDate is required"),
  endDate: z.string().trim().min(1, "endDate is required"),
  reason: z.string().trim().min(1, "reason is required").max(2000),
});

export const requestReviewSchema = z.object({
  status: z.enum(["approved", "rejected"], {
    error: "Status must be approved or rejected",
  }),
  reviewNote: z.string().trim().max(1000).optional(),
});

export const payslipCreateSchema = z.object({
  employeeId: numericIdString,
  periodMonth: z.coerce.number().int().min(1).max(12),
  periodYear: z.coerce.number().int().min(2000).max(2100),
  basicSalary: z.coerce.number().min(0),
  totalIncome: z.coerce.number().min(0),
  totalDeduction: z.coerce.number().min(0),
  status: z.enum(["draft", "published"]).default("draft"),
});

export const payslipUpdateSchema = z
  .object({
    basicSalary: z.coerce.number().min(0).optional(),
    totalIncome: z.coerce.number().min(0).optional(),
    totalDeduction: z.coerce.number().min(0).optional(),
    status: z.enum(["draft", "published"]).optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one field must be provided for update",
  });

export const settingsUpdateSchema = z.object({
  timezone: z
    .enum(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC"])
    .optional(),
  default_company_id: z.string().trim().optional(),
  default_office_id: z.string().trim().optional(),
  default_attendance_radius: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 10000, {
      message: "Default radius must be between 1 and 10000 meters",
    })
    .optional(),
  system_name: z
    .string()
    .trim()
    .min(1, "System name cannot be empty")
    .max(80)
    .optional(),
});
