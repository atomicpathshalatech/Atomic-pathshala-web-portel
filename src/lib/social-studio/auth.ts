import "server-only";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission, UnauthorizedError, ForbiddenError } from "@/lib/rbac/guard";
import { PERMISSIONS, type PermissionCode } from "@/lib/rbac/permissions";

export interface SocialStudioContext {
  userId: string;
  userName: string;
  roleName: string;
  isAdmin: boolean;
  canViewFinance: boolean;
  canDesign: boolean;
  canApprove: boolean;
  canManageSettings: boolean;
  canViewStudentNames: boolean;
  teacherId: string | null;
  teacherBatchIds: string[];
}

export async function requireSocialStudioContext(
  requiredPermission?: PermissionCode
): Promise<SocialStudioContext> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new UnauthorizedError();
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      status: true,
      contractEnd: true,
      role: { select: { name: true } },
      teacher: {
        select: {
          id: true,
          batchAssignments: { select: { batchId: true } },
        },
      },
    },
  });

  if (!user || !user.role || user.status !== "ACTIVE") {
    throw new ForbiddenError("Your account does not have active team access.");
  }

  const roleName = user.role.name;
  const isAdmin = roleName === "ADMIN" || roleName === "FOUNDER";

  const preloaded = {
    status: user.status,
    contractEnd: user.contractEnd,
    role: user.role,
  };

  const canAccess =
    isAdmin ||
    (await hasPermission(user.id, PERMISSIONS.SOCIAL_STUDIO_ACCESS, preloaded)) ||
    (await hasPermission(user.id, PERMISSIONS.ANALYTICS_VIEW, preloaded)) ||
    (await hasPermission(user.id, PERMISSIONS.FINANCE_READ, preloaded));

  if (!canAccess) {
    throw new ForbiddenError("You do not have permission to access Social Media Studio.");
  }

  if (requiredPermission && !isAdmin) {
    const hasReq = await hasPermission(user.id, requiredPermission, preloaded);
    if (!hasReq) {
      throw new ForbiddenError(`Missing required permission: ${requiredPermission}`);
    }
  }

  const [canViewFinance, canDesign, canApprove, canManageSettings, canViewStudentNames] =
    await Promise.all([
      isAdmin ||
        hasPermission(user.id, PERMISSIONS.FINANCE_READ, preloaded) ||
        hasPermission(user.id, PERMISSIONS.SOCIAL_STUDIO_FINANCE_VIEW, preloaded),
      isAdmin || hasPermission(user.id, PERMISSIONS.SOCIAL_STUDIO_DESIGN, preloaded),
      isAdmin || hasPermission(user.id, PERMISSIONS.SOCIAL_STUDIO_APPROVE, preloaded),
      isAdmin || hasPermission(user.id, PERMISSIONS.SOCIAL_STUDIO_SETTINGS, preloaded),
      isAdmin || hasPermission(user.id, PERMISSIONS.STUDENT_READ_ANY, preloaded),
    ]);

  return {
    userId: user.id,
    userName: user.name,
    roleName,
    isAdmin,
    canViewFinance,
    canDesign,
    canApprove,
    canManageSettings,
    canViewStudentNames,
    teacherId: user.teacher?.id ?? null,
    teacherBatchIds: user.teacher?.batchAssignments.map((b) => b.batchId) ?? [],
  };
}
