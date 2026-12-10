import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { UnauthorizedError, ForbiddenError } from "@/lib/rbac/guard";
import { resolveStudentForTest } from "@/lib/test-series/access";
import { computeDeadlineMs } from "@/lib/test-engine/scoring";
import { clampDwellSec } from "@/lib/test-engine/dwell";
import { testAnswerUpsertSchema } from "@/lib/validation/test";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

const ANSWER_GRACE_MS = 30_000;

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const test = await prisma.test.findUnique({
      where: { id: params.id },
      include: { batchSchedule: true },
    });
    if (!test) return apiError("Test not found", 404);
    if (!test.batchScheduleId && !test.testSeriesId && !test.chapterId && test.testType !== "DPP") {
      return apiError("This test isn't linked to a scheduled session, series, or chapter.", 400);
    }

    const { student } = await resolveStudentForTest(session.user.id, test);
    if (!student) throw new ForbiddenError();

    const attempt = await prisma.attempt.findUnique({
      where: { testId_studentId: { testId: test.id, studentId: student.id } },
    });
    if (!attempt) return apiError("You haven't started this test yet.", 404);
    if (attempt.status !== "IN_PROGRESS") return apiError("This attempt is already finalized.", 409);

    const deadlineMs = computeDeadlineMs(attempt.startedAt, test.durationMin, test.batchSchedule?.endsAt);
    // A few seconds of grace for a choice made just before time ran out.
    if (Date.now() > deadlineMs + ANSWER_GRACE_MS) return apiError("Time's up — this attempt is being finalized.", 409);

    const input = testAnswerUpsertSchema.parse(await request.json());

    const belongsToTest = await prisma.sectionQuestion.findFirst({
      where: { section: { testId: test.id }, questionId: input.questionId },
    });
    if (!belongsToTest) return apiError("That question isn't part of this test.", 400);

    if (input.selectedOption === null) {
      await prisma.attemptAnswer.deleteMany({
        where: { attemptId: attempt.id, questionId: input.questionId },
      });
      return apiSuccess({ saved: true, cleared: true });
    }

    // Per-question dwell time (optional). Stored as an absolute value, and
    // only allowed to grow — a late-arriving save with a smaller number (or an
    // old client that sends none) can never shrink an already-recorded time.
    const time = input.timeTakenSec === undefined ? undefined : clampDwellSec(input.timeTakenSec);

    const where = { attemptId_questionId: { attemptId: attempt.id, questionId: input.questionId } };
    try {
      await prisma.attemptAnswer.upsert({
        where,
        create: {
          attemptId: attempt.id,
          questionId: input.questionId,
          selectedOptionIds: [input.selectedOption],
          ...(time !== undefined ? { timeTakenSec: time } : {}),
        },
        update: { selectedOptionIds: [input.selectedOption] },
      });
    } catch (err) {
      // Two saves for a question answered for the first time can race; the row now exists.
      if ((err as { code?: string })?.code !== "P2002") throw err;
      await prisma.attemptAnswer.update({ where, data: { selectedOptionIds: [input.selectedOption] } });
    }
    // Grow-only update of the dwell, applied uniformly whether the row was just
    // created or already existed. Never shrinks an existing value.
    if (time !== undefined) {
      await prisma.attemptAnswer.updateMany({
        where: { attemptId: attempt.id, questionId: input.questionId, timeTakenSec: { lt: time } },
        data: { timeTakenSec: time },
      });
    }

    return apiSuccess({ saved: true, cleared: false });
  } catch (error) {
    return handleApiError(error);
  }
}
