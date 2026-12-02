import type { AuthRequest } from "../middleware/auth.middleware.js";

export function parseId(id: string | string[] | undefined): bigint {
  if (!id || Array.isArray(id)) {
    throw new Error("INVALID_ID");
  }

  try {
    const parsed = BigInt(id.trim());
    if (parsed <= 0n) {
      throw new Error("INVALID_ID");
    }
    return parsed;
  } catch {
    throw new Error("INVALID_ID");
  }
}

export function parsePositiveInteger(
  value: unknown,
  fieldName: string
): number | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new Error(`INVALID_${fieldName.toUpperCase()}`);
  }

  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`INVALID_${fieldName.toUpperCase()}`);
  }

  return parsed;
}

export function parseIsoDateOnly(
  value: unknown,
  errorCode = "INVALID_DATE"
): Date | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }

  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(errorCode);
  }

  const [year = 0, month = 0, day = 0] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(errorCode);
  }

  return date;
}

export function resolveScopedCompanyId(req: AuthRequest): bigint | undefined {
  const isGlobalAdmin = req.user?.roles.includes("admin") ?? false;

  if (!isGlobalAdmin && req.user?.companyId) {
    return BigInt(req.user.companyId);
  }

  const queryCompanyId = req.query.companyId;
  if (typeof queryCompanyId === "string" && queryCompanyId.trim() !== "") {
    return parseId(queryCompanyId);
  }

  return undefined;
}
