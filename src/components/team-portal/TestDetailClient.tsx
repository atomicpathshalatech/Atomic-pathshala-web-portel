"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Layers, Plus, Sparkles, CheckCircle2, ArrowRight, Download, Share2, ShieldCheck } from "lucide-react";
import { TemplateBuilder } from "@/components/team-portal/TemplateBuilder";
import { TemplateSummaryCard } from "@/components/team-portal/TemplateSummaryCard";
import { PublishTestButton } from "@/components/team-portal/PublishTestButton";
import { TestPdfDownloadModal } from "@/components/test-portal/TestPdfDownloadModal";
import { ShareTestModal } from "@/components/test-portal/ShareTestModal";
import { resolveTestQuestionTranslations } from "@/lib/questions/question-integrity";

interface TestDetailClientProps {
  test: {
    id: string;
    name: string;
    durationMin: number;
    correctMarks: number;
    status: string;
    auditStatus?: string | null;
    templateId: string | null;
    template?: {
      id: string;
      name: string;
    } | null;
    batchSchedule?: {
      batch: { id: string; name: string };
      startsAt: string | Date;
      endsAt: string | Date;
    } | null;
    sections: Array<{
      id: string;
      name: string;
      subject: string;
      targetCount: number;
      marksPerQuestion: number | null;
      negativeMarks: number | null;
      order: number;
      questions: Array<{
        id: string;
        order: number;
        marksOverride: number | null;
        question: {
          id: string;
          translations: Array<{ language: string; statement: string }>;
        };
      }>;
    }>;
  };
  isDraft: boolean;
  /** A scheduled draft: it publishes itself at this time, so there is no Publish button. */
  opensAt?: string | null;
  canPublish: boolean;
}

export function TestDetailClient({ test, isDraft, canPublish, opensAt = null }: TestDetailClientProps) {
  const router = useRouter();
  const [showTemplateModal, setShowTemplateModal] = useState(false);

  const hasTemplate = Boolean(test.templateId || (test.sections.length > 0 && test.sections[0]?.name !== "General"));
  const sectionQuestions = test.sections.flatMap((s) => s.questions.map((sq) => ({ ...sq, section: s })));
  const totalQuestions = sectionQuestions.length;

  const sectionsFormatted = test.sections.map((s) => ({
    id: s.id,
    name: s.name,
    subject: s.subject,
    targetCount: s.targetCount || 30,
    marksPerQuestion: s.marksPerQuestion,
    negativeMarks: s.negativeMarks,
    order: s.order,
    _count: { questions: s.questions.length },
  }));

  function handleTemplateApplied() {
    setShowTemplateModal(false);
    router.refresh();
  }

  function questionStatement(translations: { language: string; statement: string }[]) {
    return resolveTestQuestionTranslations(translations).body;
  }

  return (
    <div className="space-y-6">
      {/* Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">{test.name}</h1>
            {test.auditStatus && (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                Audit: {test.auditStatus}
              </span>
            )}
            {test.status && test.status !== "DRAFT" && (
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  test.status === "PUBLISHED"
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {test.status}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {test.batchSchedule && `${test.batchSchedule.batch.name} · `}
            {test.durationMin} mins · {totalQuestions} questions assigned
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ShareTestModal
            testId={test.id}
            testName={test.name}
            durationMin={test.durationMin}
            seriesName={test.batchSchedule?.batch?.name}
            triggerButton={
              <button
                type="button"
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
                title="Share Test Link with Students"
              >
                <Share2 className="w-4 h-4" /> Share Test Link
              </button>
            }
          />

                    <Link
            href={`/team/tests/${test.id}/report`}
            className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
            title="View Quality Audit, Duplicate Detection and NEET Pattern Analysis"
          >
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            Audit & Report
          </Link>

          <TestPdfDownloadModal
            testId={test.id}
            testName={test.name}
            triggerButton={
              <button
                type="button"
                className="px-3.5 py-2 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
              >
                <Download className="w-4 h-4" /> Export Test PDF
              </button>
            }
          />

          {isDraft && !hasTemplate && (
            <button
              type="button"
              onClick={() => setShowTemplateModal(true)}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
            >
              <Layers className="w-4 h-4" /> Add Template
            </button>
          )}

          {isDraft && hasTemplate && (
            <Link
              href={`/team/tests/${test.id}/author`}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
            >
              <Plus className="w-4 h-4" /> Add / Author Questions
            </Link>
          )}

          {opensAt ? (
            new Date(opensAt).getTime() > Date.now() ? (
              <span
                className="px-3.5 py-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-semibold flex items-center gap-1.5"
                title="Questions can be added and corrected until this time; then the test publishes itself and can no longer be changed."
              >
                <span className="material-symbols-outlined text-base">schedule</span>
                Publishes automatically ·{" "}
                {new Date(opensAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}
              </span>
            ) : totalQuestions === 0 ? (
              <span
                className="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-1.5"
                title="Its time came but it had no questions, so it was not published. Change its time from the chapter page."
              >
                <span className="material-symbols-outlined text-base">error</span>
                Not published — it had no questions at its time
              </span>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                {test.auditStatus === "FLAGGED" && (
                  <span
                    className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center gap-1.5"
                    title="Auto-publish was blocked because the Quality Audit Report has unresolved critical flags. Review Audit & Report or publish manually."
                  >
                    <span className="material-symbols-outlined text-base">warning</span>
                    Auto-publish blocked — Audit Flagged
                  </span>
                )}
                {isDraft && canPublish && <PublishTestButton testId={test.id} />}
              </div>
            )
          ) : (
            isDraft && canPublish && <PublishTestButton testId={test.id} />
          )}
        </div>
      </div>

      {/* State 1: No Template Applied */}
      {!hasTemplate && isDraft && (
        <div className="bg-gradient-to-br from-blue-50/70 via-white to-slate-50 border-2 border-dashed border-blue-200 rounded-3xl p-8 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 bg-blue-100 text-blue-600 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
            <Layers className="w-7 h-7" />
          </div>

          <div className="max-w-md mx-auto">
            <h3 className="text-base font-bold text-slate-900">Step 1: Apply Assessment Template</h3>
            <p className="text-xs text-slate-500 mt-1">
              Configure multi-subject sections (e.g. NEET: Physics, Chemistry, Biology) and question counts to establish this test&apos;s blueprint.
            </p>
          </div>

          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowTemplateModal(true)}
              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl shadow-md shadow-blue-500/20 flex items-center gap-2 transition"
            >
              <Sparkles className="w-4 h-4" /> Choose or Build Template
            </button>
          </div>
        </div>
      )}

      {/* State 2: Template is Active */}
      {hasTemplate && (
        <TemplateSummaryCard
          templateName={test.template?.name || "Exam Blueprint"}
          sections={sectionsFormatted}
          onChangeTemplate={isDraft ? () => setShowTemplateModal(true) : undefined}
          isReadOnly={!isDraft}
        />
      )}

      {/* Quick Action Card for Question Authoring Studio */}
      {hasTemplate && isDraft && (
        <div className="bg-gradient-to-r from-blue-50/80 via-white to-slate-50 rounded-2xl border border-blue-200/80 p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-blue-500/20">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">Dual-Column Question Authoring Studio</h4>
              <p className="text-xs text-slate-500">
                {totalQuestions > 0
                  ? `${totalQuestions} questions currently configured in this test.`
                  : "Start authoring or extracting questions for this test blueprint."}
              </p>
            </div>
          </div>

          <Link
            href={`/team/tests/${test.id}/author`}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-md shadow-blue-500/20 transition whitespace-nowrap"
          >
            <span>Open Author Studio</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      {/* Template Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <TemplateBuilder
            testId={test.id}
            initialTemplateId={test.templateId}
            onTemplateApplied={handleTemplateApplied}
            onClose={() => setShowTemplateModal(false)}
          />
        </div>
      )}
    </div>
  );
}
