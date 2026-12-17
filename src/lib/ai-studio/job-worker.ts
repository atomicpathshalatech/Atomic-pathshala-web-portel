import "server-only";
import { prisma } from "@/lib/prisma";
import { updateStudioJobProgress } from "./jobs";
import { pollVideoGenerationStatus, redispatchVideoGeneration } from "./video/providers";
import { studioProviderRouter } from "./router";
import { StudioTaskType } from "./types";
import { runContentPackage, PACKAGE_JOB_TASK_TYPE } from "./production/package-orchestrator";
import { PackageSectionKey } from "./production/package-sections";

/**
 * Content Studio job worker — the durable spine behind the AiGenerationJob
 * queue. Designed to run from a Vercel Cron (every minute) because serverless
 * functions cannot keep a long-lived in-process worker alive.
 *
 * It performs four bounded passes each tick:
 *   1. Poll in-flight VIDEO generations (PROCESSING + externalTaskId). This is
 *      the fix for the "close the tab and the clip is orphaned forever" bug —
 *      completion no longer depends on the browser polling.
 *   2. Fail in-flight video that has been stuck past VIDEO_STALE_MS.
 *   3. Action QUEUED jobs (dashboard "Retry" resets a job to QUEUED):
 *        - VIDEO  → re-dispatch to the provider (redispatchVideoGeneration)
 *        - TEXT / RESEARCH → re-run the text generation inline and complete.
 *   4. Fail non-video jobs stuck in PROCESSING/WAITING_WEBHOOK past
 *      JOB_STALE_MS (their request died mid-flight), so they stop spinning and
 *      can be retried.
 *
 * All passes are lease-guarded so overlapping cron invocations never double
 * process the same row.
 */

const LEASE_MS = 3 * 60 * 1000; // a claimed job is reserved this long
const VIDEO_STALE_MS = 20 * 60 * 1000; // in-flight video considered stuck after this
const JOB_STALE_MS = 15 * 60 * 1000; // PROCESSING/WAITING_WEBHOOK job considered dead after this
const PACKAGE_STALE_MS = 3 * 60 * 1000; // a package job idle this long is resumed

export interface JobWorkerReport {
  polled: number;
  completed: number;
  failed: number;
  redispatched: number;
  textCompleted: number;
  packageResumed: number;
  staleFailed: number;
  errors: number;
}

/**
 * Optimistically claim a job for this worker tick. Returns true only if THIS
 * call won the lease (updateMany count === 1), so concurrent ticks are safe.
 */
async function claim(jobId: string): Promise<boolean> {
  const now = new Date();
  const res = await prisma.aiGenerationJob.updateMany({
    where: {
      id: jobId,
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    },
    data: { lockedUntil: new Date(now.getTime() + LEASE_MS) },
  });
  return res.count === 1;
}

export async function runStudioJobWorker(limit = 12): Promise<JobWorkerReport> {
  const report: JobWorkerReport = {
    polled: 0,
    completed: 0,
    failed: 0,
    redispatched: 0,
    textCompleted: 0,
    packageResumed: 0,
    staleFailed: 0,
    errors: 0,
  };
  const nowMs = Date.now();

  // 1 + 2) Advance in-flight video generations server-side.
  const inflight = await prisma.videoGeneration.findMany({
    where: { status: "PROCESSING", externalTaskId: { not: null } },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  for (const vg of inflight) {
    try {
      const updated = await pollVideoGenerationStatus(vg.id, vg.createdById);
      report.polled++;
      if (updated.status === "COMPLETED") {
        report.completed++;
      } else if (updated.status === "FAILED") {
        report.failed++;
      } else if (nowMs - vg.createdAt.getTime() > VIDEO_STALE_MS) {
        const msg = "Video generation timed out — the provider did not finish in time. Please retry.";
        await prisma.videoGeneration.update({
          where: { id: vg.id },
          data: { status: "FAILED", errorMessage: msg },
        });
        if (vg.jobId) {
          await updateStudioJobProgress({ jobId: vg.jobId, status: "FAILED", progress: 100, errorMessage: msg });
        }
        report.staleFailed++;
      }
    } catch {
      report.errors++;
    }
  }

  // 3) Action QUEUED jobs (retries / resumed generations).
  const queued = await prisma.aiGenerationJob.findMany({
    where: {
      status: "QUEUED",
      cancelRequested: false,
      OR: [{ retryAt: null }, { retryAt: { lte: new Date() } }],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  for (const job of queued) {
    if (!(await claim(job.id))) continue;
    try {
      if (job.modality === "VIDEO") {
        const vg = await prisma.videoGeneration.findFirst({ where: { jobId: job.id } });
        if (!vg) {
          await updateStudioJobProgress({
            jobId: job.id,
            status: "FAILED",
            progress: 100,
            errorMessage: "No video generation row is linked to this job; cannot retry.",
          });
          report.failed++;
          continue;
        }
        await redispatchVideoGeneration(vg.id);
        report.redispatched++;
      } else if (job.modality === "TEXT" || job.modality === "RESEARCH") {
        const payload = (job.inputPayload as unknown as { prompt?: unknown } | null) ?? null;
        const prompt = typeof payload?.prompt === "string" ? payload.prompt : "";
        if (!prompt) {
          await updateStudioJobProgress({
            jobId: job.id,
            status: "FAILED",
            progress: 100,
            errorMessage: "This job has no stored prompt to re-run.",
          });
          report.failed++;
          continue;
        }
        await updateStudioJobProgress({ jobId: job.id, status: "PROCESSING", progress: 25 });
        const res = await studioProviderRouter.generateText({
          prompt,
          taskType: (job.taskType as StudioTaskType) || "GENERAL",
          preferredProvider: job.provider ?? undefined,
          preferredModel: job.model ?? undefined,
          feature: `JOB_${job.taskType}`,
          userId: job.userId,
          projectId: job.projectId ?? undefined,
          jobId: job.id,
        });
        await updateStudioJobProgress({
          jobId: job.id,
          status: "COMPLETED",
          progress: 100,
          actualCostUsd: res.costUsd ?? undefined,
          outputPayload: {
            text: res.text,
            provider: res.provider,
            model: res.model,
            inputTokens: res.inputTokens,
            outputTokens: res.outputTokens,
            durationMs: res.durationMs,
          },
        });
        report.textCompleted++;
      } else {
        // Other modalities (IMAGE/VOICE/MUSIC/SLIDE) complete at request time;
        // a stuck QUEUED row here is not re-runnable without its inputs.
        await updateStudioJobProgress({
          jobId: job.id,
          status: "FAILED",
          progress: 100,
          errorMessage: `Automatic retry is not supported for ${job.modality} jobs; please run it again from its module.`,
        });
        report.failed++;
      }
    } catch (err) {
      report.errors++;
      await updateStudioJobProgress({
        jobId: job.id,
        status: "FAILED",
        progress: 100,
        errorMessage: err instanceof Error ? err.message : String(err),
      }).catch(() => undefined);
    }
  }

  // 3b) Resume stalled Content Package jobs (orchestrator request died).
  const stalledPackages = await prisma.aiGenerationJob.findMany({
    where: {
      taskType: PACKAGE_JOB_TASK_TYPE,
      status: "PROCESSING",
      updatedAt: { lt: new Date(nowMs - PACKAGE_STALE_MS) },
      projectId: { not: null },
    },
    orderBy: { updatedAt: "asc" },
    take: 3,
  });
  for (const job of stalledPackages) {
    if (!job.projectId) continue;
    if (!(await claim(job.id))) continue;
    try {
      const pending = await prisma.contentPackageSection.findMany({
        where: { projectId: job.projectId, status: { in: ["PENDING", "GENERATING"] } },
        select: { sectionKey: true },
      });
      if (pending.length === 0) {
        await updateStudioJobProgress({ jobId: job.id, status: "COMPLETED", progress: 100 });
        continue;
      }
      await runContentPackage({
        projectId: job.projectId,
        userId: job.userId,
        jobId: job.id,
        only: pending.map((p) => p.sectionKey as PackageSectionKey),
      });
      report.packageResumed++;
    } catch {
      report.errors++;
    }
  }

  // 4) Fail non-video, non-package jobs whose in-request processing died.
  const stale = await prisma.aiGenerationJob.findMany({
    where: {
      status: { in: ["PROCESSING", "WAITING_WEBHOOK"] },
      modality: { not: "VIDEO" },
      taskType: { not: PACKAGE_JOB_TASK_TYPE },
      updatedAt: { lt: new Date(nowMs - JOB_STALE_MS) },
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  for (const job of stale) {
    if (!(await claim(job.id))) continue;
    try {
      await updateStudioJobProgress({
        jobId: job.id,
        status: "FAILED",
        progress: 100,
        errorMessage: "Generation stalled (the processing request ended before finishing). Please retry.",
      });
      report.staleFailed++;
    } catch {
      report.errors++;
    }
  }

  return report;
}
