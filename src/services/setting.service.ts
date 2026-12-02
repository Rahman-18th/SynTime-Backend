import prisma from "../config/prisma.js";

export const DEFAULT_SETTINGS = {
  timezone: "Asia/Jakarta",
  default_company_id: "",
  default_office_id: "",
  default_attendance_radius: "150",
  system_name: "SynTime",
};

export type SystemSettingsMap = typeof DEFAULT_SETTINGS;

let cachedSettings: SystemSettingsMap | null = null;
let cacheExpiresAt = 0;
const CACHE_TTL_MS = 60_000;

export function invalidateSettingsCache() {
  cachedSettings = null;
  cacheExpiresAt = 0;
}

export function timezoneToOffsetMinutes(timezone?: string): number {
  const knownOffsets: Record<string, number> = {
    "Asia/Jakarta": 420,
    "Asia/Makassar": 480,
    "Asia/Jayapura": 540,
    UTC: 0,
  };

  if (timezone && timezone in knownOffsets) {
    return knownOffsets[timezone]!;
  }

  if (timezone) {
    try {
      const now = new Date();
      const utcDate = new Date(now.toLocaleString("en-US", { timeZone: "UTC" }));
      const tzDate = new Date(now.toLocaleString("en-US", { timeZone: timezone }));
      return Math.round((tzDate.getTime() - utcDate.getTime()) / 60_000);
    } catch {
      // Fallback to env
    }
  }

  return Number(process.env.TIMEZONE_OFFSET_MINUTES ?? 420);
}

export async function getAllSettings(): Promise<SystemSettingsMap> {
  if (cachedSettings && Date.now() < cacheExpiresAt) {
    return { ...cachedSettings };
  }

  const rows = await prisma.systemSetting.findMany({
    orderBy: {
      key: "asc",
    },
  });

  const result: SystemSettingsMap = {
    ...DEFAULT_SETTINGS,
  };

  for (const row of rows) {
    if (row.key in result) {
      result[row.key as keyof SystemSettingsMap] = row.value;
    }
  }

  cachedSettings = result;
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;

  return { ...result };
}

export async function getConfiguredTimezoneOffsetMinutes(): Promise<number> {
  try {
    const settings = await getAllSettings();
    return timezoneToOffsetMinutes(settings.timezone);
  } catch {
    return Number(process.env.TIMEZONE_OFFSET_MINUTES ?? 420);
  }
}

export async function validateSettingsReferences(settings: Record<string, string>) {
  let companyId: bigint | null = null;
  let officeId: bigint | null = null;

  if (settings.default_company_id) {
    try {
      companyId = BigInt(settings.default_company_id);
    } catch {
      throw new Error("INVALID_DEFAULT_COMPANY_ID");
    }

    const company = await prisma.company.findUnique({
      where: {
        id: companyId,
      },
      select: {
        id: true,
      },
    });

    if (!company) {
      throw new Error("DEFAULT_COMPANY_NOT_FOUND");
    }
  }

  if (settings.default_office_id) {
    try {
      officeId = BigInt(settings.default_office_id);
    } catch {
      throw new Error("INVALID_DEFAULT_OFFICE_ID");
    }

    const office = await prisma.office.findUnique({
      where: {
        id: officeId,
      },
      select: {
        id: true,
        companyId: true,
      },
    });

    if (!office) {
      throw new Error("DEFAULT_OFFICE_NOT_FOUND");
    }

    if (companyId !== null && office.companyId !== companyId) {
      throw new Error("OFFICE_COMPANY_MISMATCH");
    }
  }
}

export async function updateSettings(settings: Record<string, string>) {
  const allowedKeys = Object.keys(DEFAULT_SETTINGS);

  const entries = Object.entries(settings).filter(([key]) =>
    allowedKeys.includes(key)
  );

  await prisma.$transaction(
    entries.map(([key, value]) =>
      prisma.systemSetting.upsert({
        where: {
          key,
        },
        update: {
          value,
        },
        create: {
          key,
          value,
        },
      })
    )
  );

  invalidateSettingsCache();

  return getAllSettings();
}
