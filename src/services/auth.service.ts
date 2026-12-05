import bcrypt from "bcryptjs";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import prisma from "../config/prisma.js";
import { JWT_AUDIENCE, JWT_ISSUER } from "../config/env.js";
import { sendPasswordResetOtpEmail } from "../utils/mailer.js";

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function getJwtSecret(): string {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new Error("JWT_SECRET_NOT_CONFIGURED");
  }
  return jwtSecret;
}

function hashOtp(userId: bigint, otp: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${userId.toString()}:${otp}`)
    .digest("hex");
}

function buildPasswordMarker(passwordHash: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(passwordHash)
    .digest("hex")
    .slice(0, 16);
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(actualHex, "hex");

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function loginUser(email: string, password: string) {
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
    include: {
      roles: {
        include: {
          role: {
            include: {
              permissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
        },
      },
      employee: true,
    },
  });

  if (!user) {
    throw new Error("INVALID_CREDENTIALS");
  }

  const passwordValid = await bcrypt.compare(password, user.passwordHash);

  if (!passwordValid) {
    throw new Error("INVALID_CREDENTIALS");
  }

  if (!user.isActive) {
    throw new Error("ACCOUNT_INACTIVE");
  }

  if (user.employee && user.employee.status !== "active") {
    throw new Error("EMPLOYEE_INACTIVE");
  }

  const roleNames = user.roles.map((userRole) => userRole.role.name);
  const permissionNames = Array.from(
    new Set(
      user.roles.flatMap((userRole) =>
        userRole.role.permissions.map((rp) => rp.permission.name)
      )
    )
  );

  const jwtSecret = process.env.JWT_SECRET;

  if (!jwtSecret) {
    throw new Error("JWT_SECRET_NOT_CONFIGURED");
  }

  const token = jwt.sign(
    {
      userId: user.id.toString(),
      employeeId: user.employeeId?.toString() ?? null,
      roles: roleNames,
    },
    jwtSecret,
    {
      expiresIn: "1d",
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );

  await prisma.user.update({
    where: {
      id: user.id,
    },
    data: {
      lastLoginAt: new Date(),
    },
  });

  return {
    token,
    user: {
      id: user.id.toString(),
      employeeId: user.employeeId?.toString() ?? null,
      companyId: user.employee?.companyId.toString() ?? null,
      email: user.email,
      roles: roleNames,
      permissions: permissionNames,
      employee: user.employee
        ? {
            id: user.employee.id.toString(),
            employeeNumber: user.employee.employeeNumber,
            firstName: user.employee.firstName,
            lastName: user.employee.lastName,
          }
        : null,
    },
  };
}

export async function changeUserPassword(
  userId: bigint,
  currentPassword: string,
  newPassword: string
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { employee: true },
  });

  if (!user) {
    throw new Error("USER_NOT_FOUND");
  }

  if (!user.isActive) {
    throw new Error("ACCOUNT_INACTIVE");
  }

  if (user.employee && user.employee.status !== "active") {
    throw new Error("EMPLOYEE_INACTIVE");
  }

  const currentValid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!currentValid) {
    throw new Error("INVALID_CURRENT_PASSWORD");
  }

  if (currentPassword === newPassword) {
    throw new Error("SAME_PASSWORD");
  }

  const nextHash = await bcrypt.hash(newPassword, 12);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: nextHash,
    },
  });
}

export async function requestPasswordResetOtp(email: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  const jwtSecret = getJwtSecret();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { employee: true },
  });

  if (!user || !user.isActive) {
    return;
  }

  if (user.employee && user.employee.status !== "active") {
    return;
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const otpHash = hashOtp(user.id, otp, jwtSecret);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetOtp.updateMany({
      where: {
        userId: user.id,
        usedAt: null,
      },
      data: {
        usedAt: new Date(),
      },
    });

    await tx.passwordResetOtp.create({
      data: {
        userId: user.id,
        otpHash,
        maxAttempts: OTP_MAX_ATTEMPTS,
        expiresAt,
      },
    });
  });

  await sendPasswordResetOtpEmail(user.email, otp);
}

export async function verifyPasswordResetOtp(
  email: string,
  otp: string
): Promise<{ resetToken: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const jwtSecret = getJwtSecret();
  const now = new Date();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { employee: true },
  });

  if (!user || !user.isActive || (user.employee && user.employee.status !== "active")) {
    throw new Error("INVALID_OR_EXPIRED_OTP");
  }

  const otpRecord = await prisma.passwordResetOtp.findFirst({
    where: {
      userId: user.id,
      usedAt: null,
      expiresAt: {
        gt: now,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  if (!otpRecord || otpRecord.attempts >= otpRecord.maxAttempts) {
    throw new Error("INVALID_OR_EXPIRED_OTP");
  }

  const expectedHash = hashOtp(user.id, otp.trim(), jwtSecret);
  const isMatch = timingSafeHexEqual(otpRecord.otpHash, expectedHash);

  if (!isMatch) {
    const nextAttempts = otpRecord.attempts + 1;
    await prisma.passwordResetOtp.update({
      where: { id: otpRecord.id },
      data: {
        attempts: nextAttempts,
        ...(nextAttempts >= otpRecord.maxAttempts && {
          usedAt: new Date(),
        }),
      },
    });

    throw new Error("INVALID_OR_EXPIRED_OTP");
  }

  await prisma.passwordResetOtp.update({
    where: { id: otpRecord.id },
    data: {
      usedAt: new Date(),
    },
  });

  const resetToken = jwt.sign(
    {
      purpose: "password_reset",
      userId: user.id.toString(),
      otpId: otpRecord.id.toString(),
      pwMarker: buildPasswordMarker(user.passwordHash, jwtSecret),
    },
    jwtSecret,
    {
      expiresIn: "5m",
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );

  return { resetToken };
}

export async function resetPasswordWithToken(
  resetToken: string,
  newPassword: string
): Promise<{ userId: string }> {
  const jwtSecret = getJwtSecret();

  let decoded: unknown;
  try {
    decoded = jwt.verify(resetToken, jwtSecret, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  } catch {
    throw new Error("INVALID_OR_EXPIRED_RESET_TOKEN");
  }

  if (!decoded || typeof decoded !== "object") {
    throw new Error("INVALID_OR_EXPIRED_RESET_TOKEN");
  }

  const payload = decoded as Record<string, unknown>;
  if (
    payload.purpose !== "password_reset" ||
    typeof payload.userId !== "string" ||
    typeof payload.pwMarker !== "string"
  ) {
    throw new Error("INVALID_OR_EXPIRED_RESET_TOKEN");
  }

  let userId: bigint;
  try {
    userId = BigInt(payload.userId);
  } catch {
    throw new Error("INVALID_OR_EXPIRED_RESET_TOKEN");
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { employee: true },
  });

  if (!user || !user.isActive || (user.employee && user.employee.status !== "active")) {
    throw new Error("INVALID_OR_EXPIRED_RESET_TOKEN");
  }

  const expectedMarker = buildPasswordMarker(user.passwordHash, jwtSecret);
  if (payload.pwMarker !== expectedMarker) {
    throw new Error("INVALID_OR_EXPIRED_RESET_TOKEN");
  }

  const isSameAsCurrent = await bcrypt.compare(newPassword, user.passwordHash);
  if (isSameAsCurrent) {
    throw new Error("SAME_PASSWORD");
  }

  const nextHash = await bcrypt.hash(newPassword, 12);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: nextHash,
    },
  });

  return { userId: user.id.toString() };
}
