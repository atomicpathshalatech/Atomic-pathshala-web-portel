import { canonicalChapter } from "@/lib/academic/canonical-chapter";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import {
  extractBilingualQuestionFromImage,
  extractBilingualQuestionFromText,
  generateSubjectAwareSolution,
  checkAndTranslateQuestion,
  translateQuestionContent,
  generateExpandedSolution,
  classifyQuestionMetadata,
} from "@/lib/questions/gemini-engine";
import { validateAcademicSolution } from "@/lib/questions/academic-solution-validator";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";
import { generateAndPersistQuestionMetadata } from "@/lib/questions/metadata-service";
import { toDifficulty, toQuestionType } from "@/lib/questions/create-with-code";
import {
  parseQuestionFromRawText,
  verifyTranslation,
  generateAiMetadata,
} from "@/lib/questions/ai-service";
import {
  generateQuestionsV2,
  type QuestionSourceType,
} from "@/lib/questions/question-generation-engine-v2";
import { evaluateAndRefineQuestionV2 } from "@/lib/questions/question-intelligence-engine-v2";
import { translateWithNcertEngineV2 } from "@/lib/questions/ncert-hindi-translation-engine-v2";
import { verifyPyqV2 } from "@/lib/questions/pyq-verification-engine-v2";
import {
  classifyAcademicDocument,
  extractPdfPageV2,
} from "@/lib/questions/pdf-extraction-engine-v2";
import { runAcademicQaGateV2 } from "@/lib/questions/academic-qa-gate-v2";

// Image extraction + cropping drawings in headless Chromium.
export const maxDuration = 120;

/** The paper's chapters sent by the editor (strings only, a sane amount). */
function allowedChapters(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim().slice(0, 200)).slice(0, 60);
  return list.length ? list : undefined;
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_CREATE);

    const body = await request.json();
    const { action, payload = {} } = body;

    // 1. Unified Auto-Extract (Image OCR or Raw Text)
    if (action === "auto_extract" || action === "ocr_image") {
      let result;
      if (payload.imageBase64) {
        result = await extractBilingualQuestionFromImage({
          imageBase64: payload.imageBase64,
          mimeType: payload.mimeType || "image/png",
          solutionImageBase64: payload.solutionImageBase64,
          solutionMimeType: payload.solutionMimeType || "image/png",
          subjectContext: payload.subject,
          chapterContext: payload.chapter,
          topicContext: payload.topic,
          allowedChapters: allowedChapters(payload.allowedChapters),
        });
        // Drawings (structures, diagrams) are cropped from the pasted image
        // and placed where they belong — never rewritten as text.
        const { attachPastedFigures } = await import("@/lib/questions/paste-figures");
        result = await attachPastedFigures(
          result,
          { base64: payload.imageBase64, mimeType: payload.mimeType || "image/png" },
          `${session.user.id.slice(0, 8)}-${Date.now()}`
        );
      } else if (payload.rawText?.trim()) {
        result = await extractBilingualQuestionFromText({
          rawText: payload.rawText.trim(),
          subjectContext: payload.subject,
          chapterContext: payload.chapter,
          topicContext: payload.topic,
          allowedChapters: allowedChapters(payload.allowedChapters),
        });
      } else {
        return apiError("imageBase64 or rawText is required for auto extraction.", 400);
      }

      // The chapter under its standard NCERT name (the editor's syllabus list
      // and dropdowns use those); a topic the model put in the chapter field
      // becomes the topic.
      const std = canonicalChapter(result.subject, result.chapter);
      if (std) {
        result = { ...result, chapter: std.chapter, topic: result.topic && result.topic !== "Core Concept" ? result.topic : std.topicHint ?? result.topic };
      }

      // Audit log the extraction
      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "QUESTION_AUTO_EXTRACT",
          entityType: "QuestionExtract",
          metadata: {
            confidence: result.confidence,
            isBilingual: result.isBilingual,
            subject: result.subject,
            hasFigure: result.hasFigure,
          },
        },
      }).catch(() => {});

      return apiSuccess({ result });
    }

    // 2. TRANSLATION ONLY vs. COMPLETE SYNC TRANSLATION & ALIGNMENT ENRICHMENT
    if (action === "translation_only" || (action === "check_translation" && payload.onlyTranslation === true)) {
      const result = await checkAndTranslateQuestion({
        subject: payload.subject || "Biology",
        statementEn: payload.statementEn || "",
        statementHi: payload.statementHi || "",
        optionsEn: payload.optionsEn || {},
        optionsHi: payload.optionsHi || {},
        solutionEn: payload.solutionEn || "",
        solutionHi: payload.solutionHi || "",
      });
      return apiSuccess({ result, onlyTranslation: true });
    }

    if (action === "check_translation") {
      const partialWarnings: string[] = [];
      const translationResult = await checkAndTranslateQuestion({
        subject: payload.subject || "Biology",
        statementEn: payload.statementEn || "",
        statementHi: payload.statementHi || "",
        optionsEn: payload.optionsEn || {},
        optionsHi: payload.optionsHi || {},
        solutionEn: payload.solutionEn || "",
        solutionHi: payload.solutionHi || "",
      });

      let solutionEn = normalizeCleanSolution(translationResult.solutionEn || payload.solutionEn || "");
      let solutionHi = normalizeCleanSolution(translationResult.solutionHi || payload.solutionHi || "");

      // Generate concise solution if missing or explicitly requested
      if (!solutionEn || !solutionHi || payload.regenerateSolution) {
        try {
          const solOut = await generateSubjectAwareSolution({
            subject: payload.subject || "Biology",
            statementEn: translationResult.statementEn || payload.statementEn || "",
            statementHi: translationResult.statementHi || payload.statementHi || "",
            optionsEn: translationResult.optionsEn || payload.optionsEn || {},
            optionsHi: translationResult.optionsHi || payload.optionsHi || {},
            correctAnswer: Array.isArray(payload.correctAnswer)
              ? payload.correctAnswer[0]
              : payload.correctAnswer,
            userProvidedSolution: solutionEn || solutionHi || undefined,
          });
          if (!solutionEn || payload.regenerateSolution) {
            solutionEn = normalizeCleanSolution(solOut.solutionEn);
          }
          if (!solutionHi || payload.regenerateSolution) {
            solutionHi = normalizeCleanSolution(solOut.solutionHi);
          }
        } catch (solErr: any) {
          partialWarnings.push(`Solution generation skipped: ${solErr?.message || "AI unavailable"}`);
        }
      }

      // Classify metadata (Topic, Sub-topic, Difficulty, Question Type, explicit Year only)
      let metadataResult = null;
      try {
        metadataResult = await generateAndPersistQuestionMetadata({
          questionId: typeof payload.questionId === "string" ? payload.questionId : undefined,
          statement: translationResult.statementEn || translationResult.statementHi || "",
          options: translationResult.optionsEn,
          subjectHint: payload.subject,
          chapterHint: payload.chapter,
          force: Boolean(payload.regenerateMetadata),
        });
        if (metadataResult.warning) {
          partialWarnings.push(`Metadata classification skipped: ${metadataResult.warning}`);
        }
      } catch (metaErr: any) {
        partialWarnings.push(`Metadata classification skipped: ${metaErr?.message || "AI unavailable"}`);
      }

      let persisted = Boolean(metadataResult?.persisted);
      if (typeof payload.questionId === "string" && payload.questionId.trim()) {
        const qId = payload.questionId.trim();
        await prisma.$transaction(async (tx) => {
          const existing = await tx.question.findUnique({ where: { id: qId }, select: { id: true } });
          if (!existing) return;

          if (solutionEn) {
            await tx.question.update({
              where: { id: qId },
              data: { solution: solutionEn },
            });
          }

          if (translationResult.statementEn) {
            await tx.questionTranslation.upsert({
              where: { questionId_language: { questionId: qId, language: "ENGLISH" } },
              create: {
                questionId: qId,
                language: "ENGLISH",
                statement: translationResult.statementEn,
                options: translationResult.optionsEn,
                correctOptionIds: Array.isArray(payload.correctAnswer) ? payload.correctAnswer : [payload.correctAnswer || "A"],
                solution: solutionEn || null,
              },
              update: {
                statement: translationResult.statementEn,
                options: translationResult.optionsEn,
                ...(solutionEn ? { solution: solutionEn } : {}),
              },
            });
          }

          if (translationResult.statementHi) {
            await tx.questionTranslation.upsert({
              where: { questionId_language: { questionId: qId, language: "HINDI" } },
              create: {
                questionId: qId,
                language: "HINDI",
                statement: translationResult.statementHi,
                options: translationResult.optionsHi,
                correctOptionIds: Array.isArray(payload.correctAnswer) ? payload.correctAnswer : [payload.correctAnswer || "A"],
                solution: solutionHi || null,
              },
              update: {
                statement: translationResult.statementHi,
                options: translationResult.optionsHi,
                ...(solutionHi ? { solution: solutionHi } : {}),
              },
            });
          }
          persisted = true;
        });
      }

      return apiSuccess({
        result: {
          ...translationResult,
          solutionEn,
          solutionHi,
          metadata: metadataResult?.metadata ?? null,
          metadataReviewRequired: metadataResult?.reviewRequired ?? false,
          persisted,
          partialWarnings,
          report:
            partialWarnings.length > 0
              ? `Translation synced with partial warnings: ${partialWarnings.join("; ")}`
              : "Translation, solution & metadata enriched successfully!",
        },
      });
    }

    // 3. Subject-Aware Solution Generation (with Intelligent Fallback & Normalized Payloads)
    if (action === "solution" || action === "generate_solution" || action === "generate_subject_solution") {
      const normalizeOptions = (raw: any): Record<string, string> => {
        if (!raw) return { A: "", B: "", C: "", D: "" };
        if (Array.isArray(raw)) {
          const letters = ["A", "B", "C", "D", "E", "F"];
          const out: Record<string, string> = {};
          raw.forEach((opt, idx) => {
            const key = letters[idx] || `OPT_${idx + 1}`;
            out[key] = typeof opt === "string" ? opt : opt?.text || opt?.value || String(opt || "");
          });
          return out;
        }
        if (typeof raw === "object") {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(raw)) {
            out[k.toUpperCase()] = typeof v === "string" ? v : (v as any)?.text || String(v || "");
          }
          return out;
        }
        return { A: "", B: "", C: "", D: "" };
      };

      const normalizeAnswer = (ans: any): string | undefined => {
        if (!ans) return undefined;
        if (Array.isArray(ans)) return ans[0] ? String(ans[0]).toUpperCase().trim() : undefined;
        if (typeof ans === "string") return ans.toUpperCase().trim();
        return String(ans).toUpperCase().trim();
      };

      const statementEn = (payload.statementEn || payload.statement || payload.text || "").trim();
      const statementHi = (payload.statementHi || "").trim();
      const activeStatement = statementEn || statementHi;

      if (!activeStatement) {
        return apiError("Question statement is required to generate a solution.", 400);
      }

      const optionsEn = normalizeOptions(payload.optionsEn || payload.options);
      const optionsHi = normalizeOptions(payload.optionsHi);
      const correctAnswer = normalizeAnswer(payload.correctAnswer);
      const userSelectedAnswer = payload.userSelectedAnswer ? normalizeAnswer(payload.userSelectedAnswer) : correctAnswer;
      const subject = payload.subject || "Chemistry";

      const startTime = Date.now();
      try {
        const solutionResult = await generateSubjectAwareSolution({
          subject,
          statementEn: statementEn || statementHi,
          statementHi: statementHi || statementEn,
          optionsEn,
          optionsHi,
          correctAnswer,
          userSelectedAnswer,
          userProvidedSolution: payload.userProvidedSolution,
          customInstruction: payload.customInstruction || payload.regenerationPrompt || payload.prompt,
          questionType: payload.questionType || payload.type,
          verifiedNcertContext: payload.verifiedNcertContext,
          sourceModule: payload.sourceModule || "Question Bank",
        });

        const durationMs = Date.now() - startTime;
        console.log(`[Questions AI Route] Solution generated in ${durationMs}ms for ${subject} [Tier: ${solutionResult.costEstimate?.tier || 'FREE'}]`);

        // Safe telemetry audit logging (without exposing API keys)
        await prisma.auditLog.create({
          data: {
            userId: session.user.id,
            action: "QUESTION_SOLUTION_REGENERATE",
            entityType: "QuestionSolution",
            metadata: {
              subject,
              durationMs,
              recommendedAnswer: solutionResult.recommendedAnswer,
              costInr: solutionResult.costEstimate?.costInr,
              provider: "GEMINI",
            },
          },
        }).catch(() => {});

        return apiSuccess({ solution: solutionResult });
      } catch (geminiErr: any) {
        const durationMs = Date.now() - startTime;
        const msg = geminiErr?.message || String(geminiErr);
        console.warn(`[Questions AI Route] Gemini solution generation error (${durationMs}ms): ${msg}. Engaging academic fallback...`);

        // Fallback: structured academic template. This is a FAILED generation,
        // not a verified solution — never default the answer to "A" (Problem 2).
        const fallbackAns = correctAnswer || "";
        const fallbackOutput = validateAcademicSolution({
          subject,
          statementEn: statementEn || statementHi,
          statementHi: statementHi || undefined,
          optionsEn,
          optionsHi,
          correctAnswer: fallbackAns,
          solutionEn: "",
          solutionHi: "",
          recommendedAnswer: fallbackAns,
        });

        return apiSuccess({
          solution: {
            solutionEn: fallbackOutput.solutionEn,
            solutionHi: fallbackOutput.solutionHi,
            recommendedAnswer: fallbackOutput.recommendedAnswer,
            answerMismatch: false,
            isFallback: true,
            solutionFailed: true,
            fallbackNotice: "AI solution generation failed (upstream rate limit) — this is an unverified template, not a finished solution. Please write/verify the solution manually.",
          },
        });
      }
    }

    // 4. Text Extraction (with Gemini Bilingual Engine + Instant Offline Parser Fallback)
    if (action === "extract") {
      const rawText = (payload.rawText || payload.text || "").trim();
      if (!rawText) return apiError("rawText is required for question extraction.", 400);

      try {
        const aiResult = await extractBilingualQuestionFromText({
          rawText,
          subjectContext: payload.subject,
          chapterContext: payload.chapter,
          topicContext: payload.topic,
          difficultyContext: payload.difficulty,
        });
        return apiSuccess({ result: aiResult });
      } catch (aiErr) {
        console.warn("[Questions AI Route] Gemini text extraction fallback to offline parser:", aiErr);
        const result = parseQuestionFromRawText(rawText);
        return apiSuccess({ result });
      }
    }

    if (action === "translate") {
      const translated = await translateQuestionContent({
        text: payload.text || "",
        targetLang: payload.targetLang || "HINDI",
        subject: payload.subject,
      });
      return apiSuccess({ translated });
    }

    if (action === "verify_translation") {
      const verification = await verifyTranslation(
        payload.statementEn || payload.englishText || "",
        payload.statementHi || payload.hindiText || ""
      );
      return apiSuccess({ verification });
    }

    if (action === "metadata" || action === "generate_metadata") {
      const metaResult = await generateAndPersistQuestionMetadata({
        questionId: typeof payload.questionId === "string" ? payload.questionId : undefined,
        statement: payload.statement || payload.statementEn || "",
        options: payload.options || payload.optionsEn,
        subjectHint: payload.subject,
        chapterHint: payload.chapter,
        force: Boolean(payload.force),
      });

      return apiSuccess({
        metadata: metaResult.metadata,
        persisted: metaResult.persisted,
        reviewRequired: metaResult.reviewRequired,
        preservedVerified: metaResult.preservedVerified,
        matchedTopicId: metaResult.matchedTopicId,
        ...(metaResult.warning ? { warning: metaResult.warning } : {}),
      });
    }

    if (action === "generate_questions_v2") {
      const validSources: QuestionSourceType[] = [
        "NCERT_TEXTBOOK",
        "NCERT_EXEMPLAR",
        "PYQ",
        "PDF_GROUNDING",
      ];
      const sourceType = validSources.includes(payload.sourceType)
        ? (payload.sourceType as QuestionSourceType)
        : "NCERT_TEXTBOOK";

      const generated = await generateQuestionsV2({
        subject: payload.subject || "Biology",
        classLevel: payload.classLevel,
        chapter: payload.chapter,
        topic: payload.topic,
        sourceType,
        sourceMaterial: payload.sourceMaterial,
        sourceReference: payload.sourceReference ?? null,
        examinationTarget: payload.examinationTarget,
        difficultyLevel: payload.difficultyLevel,
        questionType: payload.questionType,
        count: payload.count,
        exactSourceReproduction: Boolean(payload.exactSourceReproduction),
        avoidConcepts: Array.isArray(payload.avoidConcepts) ? payload.avoidConcepts : undefined,
        verifyWithSolutionEngine: payload.verifyWithSolutionEngine !== false,
      });

      return apiSuccess({
        questions: generated.questions,
        costEstimate: generated.costEstimate,
      });
    }

    if (action === "evaluate_difficulty_v2" || action === "refine_difficulty_v2") {
      const statement = (payload.statementEn || payload.questionText || payload.statement || "").trim();
      if (!statement) {
        return apiError("questionText or statementEn is required for difficulty evaluation.", 400);
      }

      const evaluation = await evaluateAndRefineQuestionV2({
        questionId: typeof payload.questionId === "string" ? payload.questionId : null,
        subject: payload.subject || "Physics",
        examinationTarget: payload.examinationTarget,
        originalDifficulty: payload.originalDifficulty,
        targetDifficulty: payload.targetDifficulty,
        questionText: statement,
        options: payload.optionsEn || payload.options,
        correctOption: payload.correctOption ?? (Array.isArray(payload.correctAnswer) ? payload.correctAnswer[0] : payload.correctAnswer),
        sourceMaterial: payload.sourceMaterial,
        refineIfEasy: action === "refine_difficulty_v2" || Boolean(payload.refineIfEasy),
      });

      return apiSuccess({ evaluation });
    }

    if (action === "translate_ncert_v2") {
      const text = (payload.text || payload.statementEn || "").trim();
      if (!text) {
        return apiError("text or statementEn is required for NCERT translation.", 400);
      }

      const translation = await translateWithNcertEngineV2({
        text,
        subject: payload.subject || "Biology",
        classLevel: payload.classLevel ?? null,
        chapter: payload.chapter ?? null,
        sourceLanguage: payload.sourceLanguage || "EN",
        targetLanguage: payload.targetLanguage || "HI",
        verifiedNcertGlossary: payload.verifiedNcertGlossary,
      });

      return apiSuccess({ translation });
    }

    if (action === "verify_pyq_v2") {
      const originalQuestion = (payload.originalQuestion || payload.statementEn || payload.statement || "").trim();
      if (!originalQuestion) {
        return apiError("originalQuestion or statementEn is required for PYQ verification.", 400);
      }

      const pyqVerification = await verifyPyqV2({
        questionId: typeof payload.questionId === "string" ? payload.questionId : null,
        subject: payload.subject || "Biology",
        examName: payload.examName ?? null,
        examYear: typeof payload.examYear === "number" ? payload.examYear : null,
        session: payload.session ?? null,
        questionNumber: payload.questionNumber ?? null,
        originalQuestion,
        hindiQuestion: payload.hindiQuestion ?? payload.statementHi ?? null,
        options: payload.optionsEn || payload.options || {},
        optionsHi: payload.optionsHi,
        officialAnswer: payload.officialAnswer ?? (Array.isArray(payload.correctAnswer) ? payload.correctAnswer[0] : payload.correctAnswer),
        existingSolutionEn: payload.existingSolutionEn ?? payload.solutionEn ?? null,
        existingSolutionHi: payload.existingSolutionHi ?? payload.solutionHi ?? null,
        officialSourceExcerpt: payload.officialSourceExcerpt ?? null,
        verifiedNcertContext: payload.verifiedNcertContext ?? null,
        duplicateCandidateSnippet: payload.duplicateCandidateSnippet ?? null,
        runSolutionEngine: payload.runSolutionEngine !== false,
      });

      return apiSuccess({ pyqVerification });
    }

    if (action === "extract_pdf_page_v2") {
      if (!payload.imageBase64 && !payload.nativeText?.trim()) {
        return apiError("imageBase64 or nativeText is required for PDF page extraction.", 400);
      }

      const docClass = classifyAcademicDocument({
        filename: String(payload.filename || "document.pdf"),
        sampleText: payload.nativeText || "",
      });

      const extracted = await extractPdfPageV2({
        pageNumber: Number(payload.pageNumber) || 1,
        imageBase64: payload.imageBase64,
        mimeType: payload.mimeType || "image/png",
        nativeText: payload.nativeText,
        subjectHint: payload.subject,
        bilingualExpected: Boolean(payload.bilingualExpected),
      });

      return apiSuccess({
        documentClassification: docClass,
        ...extracted,
      });
    }

    if (action === "academic_qa_gate_v2") {
      const questionEn = (payload.question_en || payload.statementEn || "").trim();
      if (!questionEn) {
        return apiError("question_en or statementEn is required for QA validation.", 400);
      }

      const qaResult = runAcademicQaGateV2({
        question_id: payload.question_id ?? payload.questionId ?? null,
        subject: payload.subject || "Biology",
        question_type: payload.question_type || payload.type,
        question_en: questionEn,
        question_hi: payload.question_hi ?? payload.statementHi ?? null,
        statements: payload.statements,
        assertion: payload.assertion ?? null,
        reason: payload.reason ?? null,
        column_i: payload.column_i,
        column_ii: payload.column_ii,
        options_en: payload.options_en || payload.optionsEn || {},
        options_hi: payload.options_hi || payload.optionsHi || null,
        images: payload.images,
        diagram_metadata: payload.diagram_metadata,
        correct_answer: payload.correct_answer ?? (Array.isArray(payload.correctAnswer) ? payload.correctAnswer[0] : payload.correctAnswer),
        verified_answer: payload.verified_answer ?? null,
        solution_en: payload.solution_en ?? payload.solutionEn ?? null,
        solution_hi: payload.solution_hi ?? payload.solutionHi ?? null,
        source_reference: payload.source_reference ?? null,
        requested_target_status: payload.requested_target_status,
      });

      return apiSuccess({ qaResult });
    }

    return apiError("Unknown AI action requested", 400);
  } catch (error: any) {
    console.error("[Questions AI Route] Execution Error:", error);
    const msg = error?.message || (typeof error === "string" ? error : "AI extraction encountered an unexpected error.");
    return apiError(msg, 500);
  }
}