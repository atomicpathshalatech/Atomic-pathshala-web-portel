import { NextRequest, NextResponse } from "next/server";
import { generateBoardExamContent } from "@/lib/ai-chat/gemini";
import {
  buildBoardExamPrompt,
  parseBoardExamJson,
  BOARDS,
  type BoardClass,
  type BoardLanguage,
  type BoardMode,
} from "@/lib/ai-chat/boardExam";
import { analyzeBoardReferences } from "@/lib/board-exam/reference-analyzer";
import { requireCurrentUser, UnauthorizedError } from "@/lib/ai-chat/auth";
import {
  hasActiveSubscription,
  getDailyQuestionsUsed,
  recordQuestionUsage,
  DAILY_FREE_LIMIT,
} from "@/lib/ai-chat/access";

export const runtime = "nodejs";
export const maxDuration = 120;

const VALID_CLASSES: BoardClass[] = ["10th", "12th"];
const VALID_LANGUAGES: BoardLanguage[] = ["bilingual", "hindi", "english", "hinglish"];
const VALID_MODES: BoardMode[] = ["most_expected", "pyq", "model_paper"];

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      board?: string;
      className?: string;
      subject?: string;
      language?: string;
      mode?: string;
    };

    const boardEntry = BOARDS.find((b) => b.value === body.board);
    if (!boardEntry) {
      return NextResponse.json({ error: "Invalid board." }, { status: 400 });
    }
    if (!body.className || !VALID_CLASSES.includes(body.className as BoardClass)) {
      return NextResponse.json({ error: "Invalid class." }, { status: 400 });
    }
    if (!body.subject?.trim()) {
      return NextResponse.json({ error: "Subject is required." }, { status: 400 });
    }

    const language = VALID_LANGUAGES.includes(body.language as BoardLanguage)
      ? (body.language as BoardLanguage)
      : "bilingual";
    const mode = VALID_MODES.includes(body.mode as BoardMode)
      ? (body.mode as BoardMode)
      : "most_expected";
    const className = body.className as BoardClass;
    const subject = body.subject.trim();

    const user = await requireCurrentUser();
    const isSubscribed = await hasActiveSubscription(user.id);
    if (!isSubscribed) {
      const used = await getDailyQuestionsUsed(user.id, "BOARD_EXAM_GENERATED");
      if (used >= DAILY_FREE_LIMIT) {
        return NextResponse.json(
          {
            error: "Aaj ke free sawaal khatam ho gaye. Subscribe karke unlimited access paayein.",
            code: "DAILY_LIMIT_REACHED",
          },
          { status: 403 }
        );
      }
    }

    // Stage 1: Retrieve & analyse ALL available DB references across all historical years
    const referenceAnalysis = await analyzeBoardReferences({
      boardCode: boardEntry.value,
      boardLabel: boardEntry.label,
      className,
      subject,
    });

    // Stage 2: Build board-specific evidence prompt
    const prompt = buildBoardExamPrompt({
      board: boardEntry.value,
      boardLabel: boardEntry.label,
      className,
      subject,
      language,
      mode,
      referenceAnalysis,
    });

    // Stage 3: Generate paper & detailed solutions
    let raw = await generateBoardExamContent(prompt);

    // Stage 4: Parse & structurally validate marks, numbering, options, and solution depth
    let paper = parseBoardExamJson(
      raw,
      boardEntry.value,
      className,
      subject,
      mode,
      language,
      referenceAnalysis
    );

    const marksOk = paper?.validationReport?.checks.find((c) => c.name === "Marks Sum Validation")?.passed;
    if (paper && !marksOk) {
      const retryPrompt = `${prompt}\n\nCORRECTION REQUIRED: Your previous response only summed to ${
        paper.questions.reduce((s, q) => s + (q.subParts ?? []).reduce((a, b) => a + (b.marks || 0), 0), 0)
      } marks across ${paper.questions.length} questions. You MUST output ALL required questions so the total marks equal ${paper.totalMarks}.`;
      const retryRaw = await generateBoardExamContent(retryPrompt);
      const retryPaper = parseBoardExamJson(
        retryRaw,
        boardEntry.value,
        className,
        subject,
        mode,
        language,
        referenceAnalysis
      );
      if (retryPaper && retryPaper.questions.length >= paper.questions.length) {
        paper = retryPaper;
      }
    }

    if (!paper) {
      return NextResponse.json(
        { error: "Could not parse a valid structured paper from AI output. Please try again." },
        { status: 502 }
      );
    }

    await recordQuestionUsage(user.id, "BOARD_EXAM_GENERATED");

    return NextResponse.json({
      paper,
      pipelineStages: [
        { stage: "Reference Retrieval & Trend Analysis", status: "COMPLETED" },
        { stage: "Board Blueprint Mapping", status: referenceAnalysis.blueprint.found ? "COMPLETED" : "FALLBACK_GUIDELINE" },
        { stage: "Question & Solution Generation", status: "COMPLETED" },
        { stage: "Structural & Depth Validation", status: paper.validationReport?.passed ? "PASSED" : "WARNINGS" },
      ],
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    }
    console.error("[Board Exam API]", error);
    return NextResponse.json({ error: "Could not generate the paper." }, { status: 500 });
  }
}
