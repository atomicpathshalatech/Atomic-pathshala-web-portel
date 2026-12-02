import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import bcrypt from "bcryptjs";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import {
  PERMISSIONS,
  ROLE_PERMISSION_DEFAULTS,
  PermissionCode,
  parseGlobalRole,
} from "@/lib/rbac/permissions";
import { generateTempPassword, sendStaffApprovalEmail } from "@/lib/email/credentials";
import { getLoginUrl } from "@/lib/email/app-url";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const canRead = await hasPermission(session.user.id, PERMISSIONS.USER_READ);
    if (!canRead) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const userId = params.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
        teacher: true,
        userPermissionOverrides: true,
        auditLogs: {
          orderBy: { createdAt: "desc" },
          take: 20,
        },
      },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Calculate effective permissions. A user with no role has none.
    const rolePermissionCodes = new Set<string>(
      user.role ? user.role.permissions.map((p) => p.permission.code) : []
    );

    // Fallback to static defaults if DB role_permissions is empty
    const defaults = user.role ? ROLE_PERMISSION_DEFAULTS[user.role.name] : undefined;
    if (rolePermissionCodes.size === 0 && defaults) {
      defaults.forEach((c) => rolePermissionCodes.add(c));
    }

    const overridesMap: Record<string, boolean> = {};
    user.userPermissionOverrides.forEach((o) => {
      overridesMap[o.permissionCode] = o.granted;
    });

    const isBlanketAdmin =
      user.role?.name === "ADMIN" || user.role?.name === "FOUNDER";

    const effectivePermissions: Record<string, boolean> = {};
    Object.values(PERMISSIONS).forEach((permCode) => {
      if (overridesMap[permCode] !== undefined) {
        effectivePermissions[permCode] = overridesMap[permCode];
      } else if (isBlanketAdmin) {
        effectivePermissions[permCode] = true;
      } else {
        effectivePermissions[permCode] = rolePermissionCodes.has(permCode);
      }
    });

    // Fetch compact activity & role output summary in parallel
    const [activityLogs, doubtsResolved, questionsCreated, dppsCreated, testsCreated, teacherSchedules] =
      await Promise.all([
        prisma.pageActivityLog.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 300,
          select: { path: true, title: true, durationSeconds: true, createdAt: true },
        }),
        prisma.doubt.count({ where: { resolvedById: userId } }),
        prisma.question.count({ where: { createdById: userId } }),
        prisma.dpp.count({ where: { createdById: userId } }),
        prisma.test.count({ where: { createdById: userId } }),
        user.teacher
          ? prisma.batchSchedule.groupBy({
              by: ["status"],
              where: { teacherId: user.teacher.id, isTest: false },
              _count: { _all: true },
            })
          : Promise.resolve([]),
      ]);

    let totalPortalTimeSec = 0;
    const dayBuckets = new Map<
      string,
      { formattedDate: string; minMs: number; maxMs: number; durationSec: number; pathCounts: Map<string, number> }
    >();
    for (const log of activityLogs) {
      const dt = new Date(log.createdAt);
      const ms = dt.getTime();
      const istKey = dt.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const formattedDate = dt.toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
      });
      const dur = Math.max(0, log.durationSeconds || 0);
      totalPortalTimeSec += dur;
      const b = dayBuckets.get(istKey) ?? {
        formattedDate,
        minMs: ms,
        maxMs: ms,
        durationSec: 0,
        pathCounts: new Map(),
      };
      b.minMs = Math.min(b.minMs, ms);
      b.maxMs = Math.max(b.maxMs, ms);
      b.durationSec += dur;
      const sectionLabel = (log.title || log.path || "/").replace(/\s*[|—-]\s*Atomic.*$/i, "").slice(0, 48);
      b.pathCounts.set(sectionLabel, (b.pathCounts.get(sectionLabel) ?? 0) + Math.max(dur, 10));
      dayBuckets.set(istKey, b);
    }
    const loginHistory = Array.from(dayBuckets.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 10)
      .map(([date, b]) => ({
        date,
        formattedDate: b.formattedDate,
        firstSeenAt: new Date(b.minMs).toISOString(),
        lastSeenAt: new Date(b.maxMs).toISOString(),
        durationSec: b.durationSec > 0 ? b.durationSec : Math.round((b.maxMs - b.minMs) / 1000),
        topSections: Array.from(b.pathCounts.entries())
          .sort((x, y) => y[1] - x[1])
          .slice(0, 3)
          .map(([label]) => label),
      }));

    const scheduleCounts = new Map(teacherSchedules.map((s) => [s.status, s._count._all]));
    const conductedClasses = scheduleCounts.get("COMPLETED") ?? 0;
    const scheduledClasses =
      (scheduleCounts.get("SCHEDULED") ?? 0) +
      (scheduleCounts.get("LIVE") ?? 0) +
      conductedClasses;
    const cancelledClasses = scheduleCounts.get("CANCELLED") ?? 0;

    return NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        photoUrl: user.photoUrl,
        status: user.status,
        role: user.role?.name ?? "NONE",
        roleLabel: user.role?.label ?? "No role",
        department: user.department,
        position: user.position,
        subjectScope: user.subjectScope,
        batchScope: user.batchScope,
        contractType: user.contractType,
        contractStart: user.contractStart,
        contractEnd: user.contractEnd,
        contractNote: user.contractNote,
        reportingManagerId: user.reportingManagerId,
        createdAt: user.createdAt.toISOString(),
        lastLoginAt: user.lastLoginAt?.toISOString() || null,
        lastActiveAt: user.lastActiveAt?.toISOString() || null,
        activitySummary: {
          totalPortalTimeSec,
          loginHistory,
          scheduledClasses,
          conductedClasses,
          cancelledClasses,
          doubtsResolved,
          questionsCreated,
          dppsCreated,
          testsCreated,
        },
        overrides: user.userPermissionOverrides,
        effectivePermissions,
        auditLogs: user.auditLogs,
        // Teacher profile details
        teacherId: user.teacher?.id ?? null,
        employeeCode: user.teacher?.employeeCode ?? null,
        displayName: user.teacher?.displayName ?? null,
        subjects: user.teacher?.subjects ?? (user.subjectScope || []),
        targetExams: user.teacher?.targetExams ?? [],
        classes: user.teacher?.classes ?? [],
        languages: user.teacher?.languages ?? [],
        experienceYears: user.teacher?.experienceYears ?? null,
        qualifications: (user.teacher?.qualifications as any) ?? [],
        experienceList: (user.teacher?.experienceList as any) ?? [],
        bio: user.teacher?.bio ?? null,
        dob: user.teacher?.dob ? user.teacher.dob.toISOString() : null,
      },
    });
  } catch (error: any) {
    console.error("Error in GET /api/team/users/[id]:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch user" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = params.id;
    const isSelf = session.user.id === userId;
    const canUpdate =
      (await hasPermission(session.user.id, PERMISSIONS.USER_UPDATE)) ||
      (await hasPermission(session.user.id, PERMISSIONS.USER_PROFILE_EDIT));

    if (!canUpdate && !isSelf) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();

    // Self-edit without admin permissions can only update identity fields
    if (!canUpdate && isSelf) {
      delete body.roleName;
      delete body.removeRole;
      delete body.status;
      delete body.department;
      delete body.position;
      delete body.contractType;
      delete body.contractStart;
      delete body.contractEnd;
      delete body.contractNote;
      delete body.subjectScope;
      delete body.batchScope;
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      include: { role: true, teacher: true },
    });

    if (!currentUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const updateData: any = {};
    const auditChanges: Record<string, { old: any; new: any }> = {};

    if (body.name !== undefined && body.name.trim() !== "" && body.name.trim() !== currentUser.name) {
      updateData.name = body.name.trim();
      auditChanges.name = { old: currentUser.name, new: updateData.name };
    }

    if (body.email !== undefined) {
      const trimmedEmail = body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
      }
      if (trimmedEmail !== currentUser.email.toLowerCase()) {
        const emailTaken = await prisma.user.findFirst({
          where: {
            email: { equals: trimmedEmail, mode: "insensitive" },
            id: { not: userId },
          },
          select: { id: true },
        });
        if (emailTaken) {
          return NextResponse.json(
            { error: "Email address is already associated with another account." },
            { status: 409 }
          );
        }
        updateData.email = trimmedEmail;
        auditChanges.email = { old: currentUser.email, new: trimmedEmail };
      }
    }

    if (body.phone !== undefined) {
      const rawPhone = body.phone ? body.phone.trim() : null;
      const cleanPhone = rawPhone ? rawPhone.replace(/\D/g, "").replace(/^0+/, "").replace(/^91(?=\d{10}$)/, "") : null;
      if (cleanPhone && !/^[6-9]\d{9}$/.test(cleanPhone)) {
        return NextResponse.json({ error: "Enter a valid 10-digit Indian mobile number." }, { status: 400 });
      }
      if (cleanPhone !== currentUser.phone) {
        if (cleanPhone) {
          const phoneTaken = await prisma.user.findFirst({
            where: {
              phone: cleanPhone,
              id: { not: userId },
            },
            select: { id: true },
          });
          if (phoneTaken) {
            return NextResponse.json(
              { error: "Mobile number is already associated with another account." },
              { status: 409 }
            );
          }
        }
        updateData.phone = cleanPhone;
        auditChanges.phone = { old: currentUser.phone, new: cleanPhone };
      }
    }

    if (body.photoUrl !== undefined && body.photoUrl !== currentUser.photoUrl) {
      updateData.photoUrl = body.photoUrl || null;
      auditChanges.photoUrl = { old: currentUser.photoUrl, new: updateData.photoUrl };
    }

    if (body.status !== undefined && body.status !== currentUser.status) {
      updateData.status = body.status;
      auditChanges.status = { old: currentUser.status, new: body.status };
    }

    if (body.department !== undefined && body.department !== currentUser.department) {
      updateData.department = body.department;
      auditChanges.department = { old: currentUser.department, new: body.department };
    }

    if (body.position !== undefined && body.position !== currentUser.position) {
      updateData.position = body.position;
      auditChanges.position = { old: currentUser.position, new: body.position };
    }

    if (body.contractType !== undefined && body.contractType !== currentUser.contractType) {
      updateData.contractType = body.contractType;
      auditChanges.contractType = { old: currentUser.contractType, new: body.contractType };
    }

    if (body.contractStart !== undefined) {
      updateData.contractStart = body.contractStart ? new Date(body.contractStart) : null;
    }

    if (body.contractEnd !== undefined) {
      updateData.contractEnd = body.contractEnd ? new Date(body.contractEnd) : null;
      auditChanges.contractEnd = { old: currentUser.contractEnd, new: body.contractEnd };
    }

    if (body.contractNote !== undefined) {
      updateData.contractNote = body.contractNote;
    }

    if (body.subjectScope !== undefined) {
      updateData.subjectScope = body.subjectScope;
      auditChanges.subjectScope = { old: currentUser.subjectScope, new: body.subjectScope };
    }

    if (body.batchScope !== undefined) {
      updateData.batchScope = body.batchScope;
      auditChanges.batchScope = { old: currentUser.batchScope, new: body.batchScope };
    }

    const currentRoleName = currentUser.role?.name ?? null;

    // Role removal — "NONE" or removeRole:true. The identity, profile and all
    // historical records are kept; only the role link is cleared and the
    // account is marked as former staff (unless the caller set a status too).
    if (body.removeRole === true || body.roleName === "NONE" || body.roleName === null) {
      if (currentUser.roleId) {
        updateData.roleId = null;
        auditChanges.role = { old: currentRoleName, new: null };
        if (body.status === undefined) {
          updateData.status = currentUser.teacher ? "EX_EDUCATOR" : "EX_TEAM_MEMBER";
          auditChanges.status = { old: currentUser.status, new: updateData.status };
        }
      }
    } else if (body.roleName && body.roleName !== currentRoleName) {
      // Role change / (re)assignment
      const resolvedRole = parseGlobalRole(body.roleName);
      if (!resolvedRole) {
        return NextResponse.json(
          {
            error: `Invalid role "${body.roleName}". Please select a valid system role (e.g. ADMIN, FOUNDER, TEACHER).`,
          },
          { status: 400 }
        );
      }

      let newRole = await prisma.role.findUnique({ where: { name: resolvedRole as any } });
      if (!newRole) {
        newRole = await prisma.role.create({
          data: {
            name: resolvedRole as any,
            label: resolvedRole.replace(/_/g, " "),
            isSystem: true,
          },
        });
      }
      updateData.roleId = newRole.id;
      auditChanges.role = { old: currentRoleName, new: resolvedRole };
      // Re-activate a formerly-parked account when a role is assigned back.
      if (
        body.status === undefined &&
        ["NO_ROLE", "APPROVAL_PENDING", "INVITED", "EX_EDUCATOR", "EX_TEAM_MEMBER"].includes(
          currentUser.status
        )
      ) {
        updateData.status = "ACTIVE";
        auditChanges.status = { old: currentUser.status, new: "ACTIVE" };
      }
    }

    // Registration -> credential email (spec: "whenever a Staff member
    // successfully completes registration"). Scoped strictly to
    // APPROVAL_PENDING -> ACTIVE — the one transition that unambiguously
    // means "brand-new account, never had a working login yet" (set by
    // POST /api/invite/[token]/register). Every OTHER reactivated status
    // (EX_TEAM_MEMBER, INACTIVE, ...) belongs to someone who already knows
    // a real password; we must not silently invalidate it, so those paths
    // are untouched — this is additive only for the true first-approval case.
    let tempPasswordForEmail: string | null = null;
    const isFirstApproval = currentUser.status === "APPROVAL_PENDING" && updateData.status === "ACTIVE";
    if (isFirstApproval) {
      tempPasswordForEmail = generateTempPassword();
      updateData.passwordHash = await bcrypt.hash(tempPasswordForEmail, 10);
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      include: { role: true },
    });

    if (isFirstApproval && tempPasswordForEmail) {
      // Same idempotencyKey convention as the invitations-approve route
      // (src/app/api/team/invitations/[id]/route.ts) — whichever admin
      // path reaches this exact APPROVAL_PENDING -> ACTIVE transition
      // first is the only one that ever actually sends this email.
      await sendStaffApprovalEmail({
        idempotencyKey: `registration:${updatedUser.id}`,
        recipientUserId: updatedUser.id,
        fullName: updatedUser.name,
        email: updatedUser.email,
        password: tempPasswordForEmail,
        loginUrl: getLoginUrl(),
        roleLabel: updatedUser.role?.label ?? body.roleName?.replace(/_/g, " ") ?? "Team Member",
        // Teacher.department is what invite-registration actually sets
        // (see the identical comment in team/invitations/[id]/route.ts) —
        // currentUser was fetched before this update, but department never
        // changes as part of this PATCH, so it's still accurate here.
        department: currentUser.teacher?.department || updatedUser.department || "—",
      }).catch((err) => console.error("[team/users PATCH] credentials email failed:", err));
    }

    // Write Audit Log if any changes occurred
    if (Object.keys(auditChanges).length > 0) {
      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_PROFILE_UPDATE",
          entityType: "User",
          entityId: userId,
          metadata: {
            targetUserId: userId,
            targetUserName: updatedUser.name,
            changedFields: Object.keys(auditChanges),
            changes: auditChanges,
          },
        },
      });

      // Dedicated, queryable role-change entries — every role assignment /
      // removal records who did it, whose role, old -> new, and an optional
      // reason (spec: role changes must be individually auditable).
      if (auditChanges.role) {
        const roleReason = typeof body.reason === "string" ? body.reason.trim() : null;
        await prisma.auditLog.create({
          data: {
            userId: session.user.id,
            action: auditChanges.role.new === null ? "ROLE_REMOVED" : "ROLE_ASSIGNED",
            entityType: "USER",
            entityId: userId,
            metadata: {
              targetUserName: updatedUser.name,
              oldRole: auditChanges.role.old,
              newRole: auditChanges.role.new,
              resultingStatus: updatedUser.status,
              reason: roleReason,
            },
          },
        });
      }
    }

    // Teacher record synchronization
    const teacherUpdate: any = {};
    if (body.displayName !== undefined) teacherUpdate.displayName = body.displayName || null;
    if (body.employeeCode !== undefined && body.employeeCode.trim() !== "") {
      teacherUpdate.employeeCode = body.employeeCode.trim();
    }
    if (body.department !== undefined && body.department.trim() !== "") {
      teacherUpdate.department = body.department.trim();
    }
    if (body.subjects !== undefined && Array.isArray(body.subjects)) {
      teacherUpdate.subjects = body.subjects;
    }
    if (body.targetExams !== undefined && Array.isArray(body.targetExams)) {
      teacherUpdate.targetExams = body.targetExams;
    }
    if (body.classes !== undefined && Array.isArray(body.classes)) {
      teacherUpdate.classes = body.classes;
    }
    if (body.languages !== undefined && Array.isArray(body.languages)) {
      teacherUpdate.languages = body.languages;
    }
    if (body.experienceYears !== undefined) {
      teacherUpdate.experienceYears = body.experienceYears || null;
    }
    if (body.qualifications !== undefined && Array.isArray(body.qualifications)) {
      teacherUpdate.qualifications = body.qualifications;
    }
    if (body.experienceList !== undefined && Array.isArray(body.experienceList)) {
      teacherUpdate.experienceList = body.experienceList;
    }
    if (body.bio !== undefined) {
      teacherUpdate.bio = body.bio || null;
    }
    if (body.dob !== undefined) {
      teacherUpdate.dob = body.dob ? new Date(body.dob) : null;
    }

    let updatedTeacher: any = null;
    if (currentUser.teacher) {
      if (Object.keys(teacherUpdate).length > 0) {
        updatedTeacher = await prisma.teacher.update({
          where: { id: currentUser.teacher.id },
          data: teacherUpdate,
        });
      }
    } else if (
      (body.roleName === "TEACHER" || updatedUser.role?.name === "TEACHER") &&
      (body.employeeCode || (body.subjects && body.subjects.length > 0) || body.department)
    ) {
      updatedTeacher = await prisma.teacher.create({
        data: {
          userId: userId,
          employeeCode: body.employeeCode?.trim() || `EMP-${Date.now().toString().slice(-6)}`,
          department: body.department?.trim() || updatedUser.department || "Academic",
          subjects: body.subjects && body.subjects.length > 0 ? body.subjects : ["General"],
          displayName: body.displayName?.trim() || null,
          targetExams: body.targetExams || [],
          classes: body.classes || [],
          languages: body.languages || [],
          experienceYears: body.experienceYears?.trim() || null,
          qualifications: body.qualifications || [],
          experienceList: body.experienceList || [],
          bio: body.bio?.trim() || null,
          dob: body.dob ? new Date(body.dob) : null,
        },
      });
    }

    return NextResponse.json({
      success: true,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        phone: updatedUser.phone,
        photoUrl: updatedUser.photoUrl,
        status: updatedUser.status,
        role: updatedUser.role?.name ?? "NONE",
        department: updatedUser.department,
        position: updatedUser.position,
        teacherId: updatedTeacher?.id ?? currentUser.teacher?.id ?? null,
        employeeCode: updatedTeacher?.employeeCode ?? currentUser.teacher?.employeeCode ?? null,
        displayName: updatedTeacher?.displayName ?? null,
        subjects: updatedTeacher?.subjects ?? body.subjects ?? [],
      },
    });
  } catch (error: any) {
    console.error("Error in PATCH /api/team/users/[id]:", error);
    return NextResponse.json({ error: error.message || "Failed to update user" }, { status: 500 });
  }
}

/**
 * Permanently removes a staff/team member's account. Deliberately distinct
 * from the PATCH status toggle (handleToggleStatus in
 * UserManagementConsole.tsx) that already covers "deactivate without
 * losing anything" — this route used to just call that same soft
 * deactivation under the DELETE verb, which meant no real delete
 * capability existed anywhere for staff/team accounts despite USER_DELETE
 * already being enforced here and PERMISSIONS.USER_DELETE only ever being
 * held by ADMIN/FOUNDER (see hasPermission's role bypass in
 * src/lib/rbac/guard.ts).
 *
 * If the target has a Teacher profile, the same Lecture-instructor guard
 * deleteTeacherCascading uses is applied first (Lecture.teacherId has no
 * onDelete clause in schema.prisma, so it would otherwise fail with a raw
 * FK violation). Any other unexpected FK restriction is caught and turned
 * into a clear, actionable error instead of a 500 — this schema is large
 * enough that auditing every one of User's relations up front isn't
 * practical; this mirrors the same safety net src/app/api/team/resources/
 * delete/route.ts already uses for exactly this class of risk.
 */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const canDelete = await hasPermission(session.user.id, PERMISSIONS.USER_DELETE);
    if (!canDelete) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const userId = params.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, teacher: { select: { id: true } } },
    });
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (user.teacher) {
      const lectureCount = await prisma.lecture.count({ where: { teacherId: user.teacher.id } });
      if (lectureCount > 0) {
        return NextResponse.json(
          {
            error: `This user is still the instructor of record on ${lectureCount} lecture(s). Reassign or delete those lectures first, then delete the user.`,
          },
          { status: 409 }
        );
      }
    }

    try {
      await prisma.user.delete({ where: { id: userId } });
    } catch (deleteErr: any) {
      const reason =
        typeof deleteErr?.message === "string" && deleteErr.message.includes("Foreign key constraint")
          ? "This user still has records referencing their account that couldn't be automatically removed. Deactivate the account instead, or clear those records first."
          : deleteErr?.message || "Failed to delete user.";
      return NextResponse.json({ error: reason }, { status: 409 });
    }

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "USER_DELETED",
        entityType: "USER",
        entityId: userId,
        metadata: {
          targetUserName: user.name,
          targetUserEmail: user.email,
        },
      },
    });

    return NextResponse.json({ success: true, message: "User permanently deleted." });
  } catch (error: any) {
    console.error("Error in DELETE /api/team/users/[id]:", error);
    return NextResponse.json({ error: error.message || "Failed to delete user" }, { status: 500 });
  }
}
