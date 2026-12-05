import prisma from "../config/prisma.js";

export async function getEmployeeProfile(employeeId: bigint) {
  return prisma.employee.findUnique({
    where: {
      id: employeeId,
    },
    include: {
      company: true,
      department: true,
      office: true,
      user: true,
    },
  });
}

export async function updateEmployeeProfile(
  employeeId: bigint,
  userId: bigint,
  data: {
    firstName: string;
    lastName?: string | null;
    email: string;
    phone?: string | null;
  }
) {
  const normalizedEmail = data.email.trim().toLowerCase();
  const normalizedFirstName = data.firstName.trim();

  return prisma.$transaction(async (tx) => {
    const updateData: Parameters<typeof tx.employee.update>[0]["data"] = {
      firstName: normalizedFirstName,
      email: normalizedEmail,
    };

    if (data.lastName !== undefined) {
      updateData.lastName = data.lastName;
    }

    if (data.phone !== undefined) {
      updateData.phone = data.phone;
    }

    await tx.employee.update({
      where: {
        id: employeeId,
      },
      data: updateData,
    });

    await tx.user.updateMany({
      where: {
        id: userId,
        employeeId,
      },
      data: {
        email: normalizedEmail,
      },
    });

    return tx.employee.findUnique({
      where: {
        id: employeeId,
      },
      include: {
        company: true,
        department: true,
        office: true,
        user: true,
      },
    });
  });
}

export async function updateEmployeeAvatar(
  employeeId: bigint,
  avatarPath: string | null
) {
  const existing = await prisma.employee.findUnique({
    where: {
      id: employeeId,
    },
    select: {
      avatarPath: true,
    },
  });

  if (!existing) {
    return null;
  }

  const updated = await prisma.employee.update({
    where: {
      id: employeeId,
    },
    data: {
      avatarPath,
    },
    include: {
      company: true,
      department: true,
      office: true,
      user: true,
    },
  });

  return {
    updated,
    previousAvatarPath: existing.avatarPath,
  };
}
