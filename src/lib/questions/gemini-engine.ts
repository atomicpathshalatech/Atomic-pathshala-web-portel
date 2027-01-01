import { GoogleGenerativeAI } from "@google/generative-ai";
import { parseAiJson } from "@/lib/ai/latex-json";
import { geminiKeyManager, CostEstimateResult } from "@/lib/ai/gemini-key-manager";
import { GEMINI_TEXT_MODELS, classifyGeminiFailure, usableModels, isQuotaError, isQuotaOut, markQuotaOut, markModelBusy } from "@/lib/ai/gemini-models";
import { hedge, rotated } from "@/lib/ai/hedge";
import { validateAcademicSolution } from "@/lib/questions/academic-solution-validator";
import { reconcileExtractedAnswer } from "@/lib/questions/answer-consistency";
import {
  buildUnifiedSolutionPrompt,
  parseUnifiedSolutionResponse,
  type UnifiedSolutionInput,
  type UnifiedSolutionOutput,
} from "@/lib/solutions/unified-solution-engine";

export interface ExtractedQuestionData {
  /** Drawings in the pasted image, to be cropped by the caller (image extraction only). */
  figures?: { place: string; box: number[] }[];
  statementEn: string;
  statementHi: string;
  optionsEn: {
    A: string;
    B: string;
    C: string;
    D: string;
    [key: string]: string;
  };
  optionsHi: {
    A: string;
    B: string;
    C: string;
    D: string;
    [key: string]: string;
  };
  /** Empty when the answer could not be verified (Problem 2: never silently defaults to "A"). */
  correctAnswer: string[];
  /** True only when the AI's answer and its own written solution agree. */
  answerVerified?: boolean;
  /** True when the AI's answer and its solution name different options — answer left empty, teacher must decide. */
  answerMismatch?: boolean;
  /** The letter the AI stated (before reconciliation), for the teacher to see. */
  aiSuggestedAnswer?: string[];
  /** The letter the written solution concludes (before reconciliation), for the teacher to see. */
  solutionAnswer?: string[];
  solutionEn: string;
  solutionHi: string;
  hasFigure: boolean;
  figureCaption?: string;
  subject: "Physics" | "Chemistry" | "Biology" | "Mathematics" | "Science";
  chapter: string;
  topic: string;
  subTopic?: string;
  difficulty: "EASY" | "MEDIUM" | "HARD" | "VERY_HARD";
  type: "SINGLE_CORRECT" | "MULTI_CORRECT" | "INTEGER" | "ASSERTION_REASON" | "MATCH_THE_COLUMN";
  category: string;
  pyqSource?: string;
  /** Detected from a printed tag like "NEET 2019" / "AIPMT 2007" / "JEE Main 2023 (24 Jan Shift 1)". */
  pyqExam?: "NEET" | "JEE_MAINS" | "JEE_ADVANCED";
  pyqYear?: number;
  pyqMonth?: string;
  pyqQuestionNumber?: string;
  tags: string[];
  isBilingual: boolean;
  aiTranslatedHi?: boolean;
  aiTranslatedEn?: boolean;
  confidence: number;
  costEstimate?: CostEstimateResult;
}

/**
 * Compact, question-type-adaptive bilingual solution rules:
 * concise and accurate without repetitive headings, generic filler, or
 * redundant option-by-option boilerplate.
 */
const SOLUTION_FORMAT_RULES = `SHORT STEP-BY-STEP BILINGUAL SOLUTION FORMAT (Concise, accurate, zero filler):
   Write the solution as a few short numbered steps — NEVER one long paragraph. Do NOT use Markdown headings (###), horizontal rules (---), bold, emojis, repeated conclusions, or generic filler.

   Step Format:
   - Start each step on its own line: "Step 1:", "Step 2:", "Step 3:" (Hindi: "चरण 1:", "चरण 2:", "चरण 3:").
   - Keep each step to ONE short sentence — one idea per step. Prefer 2-4 steps total.
   - End with a final line: "Answer: (<option>) <one short reason>" (Hindi: "उत्तर: (<option>) <एक छोटा कारण>").
   - solutionEn and solutionHi must have the SAME number of steps and the SAME content.

   Question-Type Rules:
   - Simple factual MCQs: 1-2 steps giving the core fact/rule, then the Answer line.
   - Conceptual MCQs: state the governing principle in step 1, the key reasoning in step 2, then the Answer line.
   - Numerical questions: formula as one step, substitution as the next, result (with units) as the next, then the Answer line.
   - Assertion-Reason / Statement questions: one step on the truth of each Assertion/Reason (or Statement I/II) and whether Reason explains Assertion, then the Answer line.
   - Diagram-based questions: one step on the relevant diagram/structure feature, then the Answer line.
   - Do NOT include option-by-option analysis unless a distractor is a common trap worth exactly one short step.
   - Use $...$ / $$...$$ for all math/chemistry. Optionally append "NCERT: <Class & Chapter>" ONLY if 100% certain of the exact NCERT chapter; NEVER fabricate an NCERT reference.`;

const SOLUTION_EXAMPLE_EN = "Step 1: A genus groups closely related species that share common correlated characters.\\nStep 2: Species within one genus are more alike than species of different genera.\\nAnswer: (X) a group of related species.\\nNCERT: Class 11 Biology — The Living World";
const SOLUTION_EXAMPLE_HI = "चरण 1: वंश (Genus) संबंधित प्रजातियों का समूह है जिनमें समान सहसंबंधित लक्षण होते हैं।\\nचरण 2: एक ही वंश की प्रजातियाँ अलग-अलग वंशों की प्रजातियों की तुलना में अधिक समान होती हैं।\\nउत्तर: (X) संबंधित प्रजातियों का समूह।\\nNCERT: कक्षा 11 जीव विज्ञान — जीव जगत";

// Model order and retired / blocked handling live in one shared place.
const GEMINI_MODELS = GEMINI_TEXT_MODELS;

/**
 * Executes a Gemini request with automatic Free-Tier priority rotation, 
 * cooldown on 429 errors, and fallback to Paid-Tier keys.
 */
export async function executeGeminiWithFailover<T>(
  task: (client: GoogleGenerativeAI, modelName: string, meta: { key: string; tier: "FREE" | "PAID"; index: number }) => Promise<T>,
  opts: { models?: readonly string[] } = {}
): Promise<T> {
  return geminiKeyManager.executeWithRotation(async (client, meta) => {
    let lastError: any = null;
    let quotaError: any = null;
    for (const modelName of usableModels(opts.models ?? GEMINI_MODELS)) {
      // This key has no quota left on this model (found a moment ago): skip the pair.
      if (isQuotaOut(meta.key, modelName)) continue;
      try {
        return await task(client, modelName, meta);
      } catch (err: any) {
        // A blocked/invalid key fails on every model — go straight to the next key.
        if (classifyGeminiFailure(err, meta.key, modelName) === "next-key") throw err;
        // Out of quota on THIS model only: the same key may still work on the next one.
        if (isQuotaError(err)) {
          markQuotaOut(meta.key, modelName);
          quotaError = err;
          continue;
        }
        lastError = err;
        const msg = String(err?.message || err);
        if (msg.includes("503") || msg.toLowerCase().includes("high demand") || msg.toLowerCase().includes("busy")) {
          markModelBusy(modelName);
        }
        // If model not found or transient model error, try next model in hierarchy
        console.warn(`[Gemini Engine] Model ${modelName} failed, trying fallback: ${msg}`);
      }
    }
    // Only quota refusals on every model: the key really is used up (it is rested).
    throw lastError || quotaError || new Error("429 quota: this key has no quota left on any model");
  });
}

/** No single request to the AI service may hang longer than this. */
const INTERACTIVE_REQUEST_TIMEOUT_MS = 25_000;

/**
 * For work a person is waiting on at the screen (extracting one question,
 * its solution, a translation check): the same failover, but a slow or busy
 * model is not waited out — after 5 s a second attempt starts alongside on
 * the fast model (then a third on another), and the first answer wins. See
 * src/lib/ai/hedge.ts. Not for long batch jobs.
 */
export async function executeGeminiInteractive<T>(
  task: (client: GoogleGenerativeAI, modelName: string, meta: { key: string; tier: "FREE" | "PAID"; index: number }) => Promise<T>
): Promise<T> {
  // Lane 0: the normal order (best model first; a healthy call answers in
  // 4–11 s). Lane 1 begins with the fast last-resort model, which stays up when
  // the main ones report "high demand"; lane 2 begins in the middle of the list.
  const starts = [0, GEMINI_MODELS.length - 1, 3];
  // One request that hangs counts as a failed attempt (the next model is tried).
  const bounded: typeof task = (client, modelName, meta) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${modelName} did not answer in ${INTERACTIVE_REQUEST_TIMEOUT_MS / 1000} s`)), INTERACTIVE_REQUEST_TIMEOUT_MS);
      // The request itself is cancelled at the limit too, so a stalled one
      // does not keep its connection busy behind the next attempt.
      const limited = new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "getGenerativeModel") {
            return (params: Parameters<GoogleGenerativeAI["getGenerativeModel"]>[0], options?: Parameters<GoogleGenerativeAI["getGenerativeModel"]>[1]) =>
              target.getGenerativeModel(params, { ...options, timeout: INTERACTIVE_REQUEST_TIMEOUT_MS });
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      task(limited, modelName, meta).then(
        (v) => (clearTimeout(timer), resolve(v)),
        (e) => (clearTimeout(timer), reject(e))
      );
    });
  return hedge((lane) => executeGeminiWithFailover(bounded, { models: rotated(GEMINI_MODELS, starts[lane] ?? lane) }), {
    lanes: starts.length,
    hedgeAfterMs: 5000,
  });
}

/**
 * ALL-IN-ONE Multimodal Ingestion Engine:
 * In a SINGLE API CALL, extracts image content, performs NCERT Hindi/English translation,
 * deduces correct answer, generates 4-step bilingual solution, and classifies curriculum taxonomy.
 */
/**
 * The metadata part of both extraction prompts. Difficulty is judged from the
 * question (a "MEDIUM" hint used to be sent with every request and came back
 * as the answer); a printed PYQ tag is read; the chapter is chosen from the
 * paper's syllabus when one is given.
 */
function metadataInstructions(allowedChapters?: string[]) {
  const chapterRule = allowedChapters?.length
    ? `"chapter": MUST be exactly one of these (the paper's syllabus): ${allowedChapters.map((c) => JSON.stringify(c)).join(", ")}. Pick the one the question belongs to.`
    : `"chapter": the exact official NCERT chapter title (Class 11 or 12).`;
  return `CURRICULUM METADATA (fill every field — never leave topic or subTopic empty):
   - "subject": "Physics" | "Chemistry" | "Biology" | "Mathematics"
   - ${chapterRule}
   - "topic": the NCERT topic (section) inside that chapter the question tests, e.g. "Kirchhoff's Rules".
   - "subTopic": the narrower concept, e.g. "Loop Law".
   - "type": "SINGLE_CORRECT" | "MULTI_CORRECT" | "INTEGER" | "ASSERTION_REASON" | "MATCH_THE_COLUMN" | "STATEMENT_BASED"
   - "difficulty": judge THIS question — do not default to MEDIUM:
       EASY = direct NCERT fact / definition / single formula, one step.
       MEDIUM = two concepts or 2–3 steps, or a statement/assertion check of standard facts.
       HARD = multi-concept, lengthy calculation, tricky options or exceptions, or a less-known NCERT line.
   - "pyq": if the question carries a printed exam tag (e.g. "NEET 2019", "AIPMT 2007", "NEET (Odisha) 2019",
     "[JEE Main 2023 (24 Jan Shift 1)]", "JEE Advanced 2021"), return
     {"exam": "NEET" | "JEE_MAINS" | "JEE_ADVANCED", "year": 2019, "month": "January" or null, "questionNumber": "37" or null}.
     AIPMT and NEET-UG count as "NEET". No tag printed → "pyq": null. Never guess a year.`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The PYQ details from the model's "pyq" field, checked; and the category that goes with them. */
function readPyq(parsed: any): Pick<ExtractedQuestionData, "pyqExam" | "pyqYear" | "pyqMonth" | "pyqQuestionNumber" | "category"> {
  const q = parsed?.pyq;
  const raw = typeof q?.exam === "string" ? q.exam.toUpperCase() : "";
  const exam = raw.includes("ADV") ? "JEE_ADVANCED" : raw.includes("JEE") || raw.includes("MAIN") ? "JEE_MAINS" : raw.includes("NEET") || raw.includes("AIPMT") ? "NEET" : "";
  const year = Number(q?.year);
  if (!exam || !Number.isInteger(year) || year < 1985 || year > new Date().getFullYear()) {
    return { category: "NCERT Canonical" };
  }
  const m = typeof q?.month === "string" ? q.month.trim().toLowerCase().slice(0, 3) : "";
  const month = m ? MONTHS.find((x) => x.toLowerCase().startsWith(m)) : undefined;
  return {
    pyqExam: exam,
    pyqYear: year,
    pyqMonth: month,
    pyqQuestionNumber: q?.questionNumber != null && String(q.questionNumber).trim() ? String(q.questionNumber).trim() : undefined,
    category: exam === "NEET" ? "NEET_PYQ" : exam === "JEE_MAINS" ? "JEE_MAINS_PYQ" : "JEE_ADVANCED_PYQ",
  };
}

const DIFFICULTIES = new Set(["EASY", "MEDIUM", "HARD", "VERY_HARD"]);
function readDifficulty(v: unknown): ExtractedQuestionData["difficulty"] {
  const d = typeof v === "string" ? v.trim().toUpperCase().split(" ").join("_") : "";
  return (DIFFICULTIES.has(d) ? d : "MEDIUM") as ExtractedQuestionData["difficulty"];
}

export async function extractBilingualQuestionFromImage({
  imageBase64,
  mimeType = "image/png",
  solutionImageBase64,
  solutionMimeType = "image/png",
  subjectContext,
  chapterContext,
  topicContext,
  allowedChapters,
}: {
  imageBase64: string;
  mimeType?: string;
  solutionImageBase64?: string;
  solutionMimeType?: string;
  subjectContext?: string;
  chapterContext?: string;
  topicContext?: string;
  /** Ignored: difficulty is judged from the question. */
  difficultyContext?: string;
  allowedChapters?: string[];
}): Promise<ExtractedQuestionData> {
  const cleanQuestionBase64 = imageBase64.includes(";base64,")
    ? (imageBase64.split(";base64,")[1] ?? "").trim()
    : imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim();

  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    });

    const contextInstruction = subjectContext
      ? `Curriculum context (a hint, the question decides): Subject: "${subjectContext}"${chapterContext ? `, Chapter: "${chapterContext}"` : ""}${topicContext ? `, Topic: "${topicContext}"` : ""}.`
      : "";

    const systemPrompt = `You are the Master Question Ingestion Engine for NEET, JEE Main, and NCERT examinations (Atomic Pathshala).
${contextInstruction}

YOUR TASK (ALL-IN-ONE INGESTION IN A SINGLE RESPONSE):
1. EXTRACT QUESTION & OPTIONS:
   - Extract English question into "statementEn" and options into "optionsEn" { A, B, C, D }.
   - Extract Hindi question into "statementHi" and options into "optionsHi" { A, B, C, D }.
   - ALL-IN-ONE TRANSLATION REQUIREMENT:
     * If the image is English-only: Extract English AND generate authentic NCERT Hindi translation (Devanagari script) for "statementHi" and "optionsHi" { A, B, C, D }.
     * If the image is Hindi-only: Extract Hindi AND generate authentic NCERT English translation for "statementEn" and "optionsEn" { A, B, C, D }.
     * If the image contains both: Extract both versions with 1:1 option alignment (Option 1 ↔ A, Option 2 ↔ B, etc.).
     * A translation must say exactly what the printed question says — no added names, formulas or hints — and keep every [FIGURE] marker in the same place.
   - Standard LaTeX notation $...$ for all inline math, equations, symbols, fractions, powers, and chemical formulas (e.g. $\\text{H}_2\\text{SO}_4$, $\\text{Ca}^{2+}$).
   - WRAP OPTION MATH IN $...$ TOO: every option's formula must be inside $...$ exactly like the statement. e.g. an option printed "K=[A]^{1/2} [B]^{1/2} [C]^{-1}" must be written "$K=[A]^{1/2} [B]^{1/2} [C]^{-1}$". Never leave a power, subscript or fraction like ^{1/2} outside $...$.
    - EXACT TRANSCRIPTION (MOST IMPORTANT): copy the question and every option exactly as printed — same words, same order, same numbers and symbols. NEVER add a name, formula, explanation or any word that is not printed. Example: if the image shows a drawn ring structure with "The total degree of unsaturation of the following hydrocarbon is:", the statement is exactly that sentence followed by [FIGURE] — do NOT write "naphthalene" or "C10H8".
    - DRAWINGS ARE NEVER TURNED INTO TEXT: any drawn chemical structure (skeletal / ring / line-angle / Fischer / Newman / wedge-dash), reaction scheme drawing, diagram, graph, circuit, apparatus or picture is cropped from the image by the system. Put the marker [FIGURE] exactly where the drawing sits — in the statement, or as the option's text if that option is a drawing — in BOTH languages, and list each drawing in "figures" as {"place":"STATEMENT"|"A"|"B"|"C"|"D","box":[ymin,xmin,ymax,xmax]} with box normalized 0–1000 on the image, covering the whole drawing with its own atom/axis labels but not the surrounding text or the option label like (A).
    - Formulas that are TYPED as text in the image (e.g. H2SO4, CH3-CH2-OH, [Fe(CN)6]4-) are written in LaTeX inside $...$.

2. SCIENTIFICALLY VERIFIED CORRECT ANSWER (decide this ONLY AFTER writing the full solution in step 3):
   - First work the question out in the solution (step 3). Then state the option your own working proves correct in "correctAnswer" (e.g. ["C"]). The solution's final "Answer:" line and "correctAnswer" MUST name the same option.
   - If the image has a visibly marked/printed answer key, report that letter.
   - If you are NOT scientifically certain, leave "correctAnswer" as [] — do NOT guess and do NOT default to "A". An unverified answer must be left empty for the teacher to decide.

3. ${SOLUTION_FORMAT_RULES}

4. ${metadataInstructions(allowedChapters)}
   - "hasFigure": true/false (if question relies on a diagram/graph/circuit) and "figureCaption".

RETURN STRICT JSON SCHEMA:
{
  "statementEn": "English question statement with LaTeX math",
  "statementHi": "Hindi question statement with Devanagari and LaTeX math",
  "optionsEn": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "optionsHi": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "solutionEn": "${SOLUTION_EXAMPLE_EN}",
  "solutionHi": "${SOLUTION_EXAMPLE_HI}",
  "correctAnswer": [],
  "hasFigure": false,
  "figureCaption": "",
  "figures": [],
  "subject": "Physics",
  "chapter": "Current Electricity",
  "topic": "Kirchhoff's Rules",
  "subTopic": "Loop Law",
  "difficulty": "HARD",
  "type": "SINGLE_CORRECT",
  "pyq": {"exam": "NEET", "year": 2019, "month": null, "questionNumber": null},
  "confidence": 95
}`;

    const parts: any[] = [
      { text: systemPrompt },
      {
        inlineData: {
          data: cleanQuestionBase64,
          mimeType: mimeType || "image/png",
        },
      },
    ];

    if (solutionImageBase64) {
      const cleanSolutionBase64 = solutionImageBase64.includes(";base64,")
        ? (solutionImageBase64.split(";base64,")[1] ?? "").trim()
        : solutionImageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim();
      parts.push({ text: "Below is the attached SOLUTION REFERENCE image for this question:" });
      parts.push({
        inlineData: {
          data: cleanSolutionBase64,
          mimeType: solutionMimeType || "image/png",
        },
      });
    }

    const response = await model.generateContent(parts);
    const text = response.response.text().trim();
    const cleanJson = text.replace(/^```json\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = parseAiJson<any>(cleanJson);

    // Calculate token usage & cost in Paise
    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(systemPrompt.length / 4) + 256;
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(text.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      statementEn: parsed.statementEn || "",
      statementHi: parsed.statementHi || "",
      optionsEn: {
        A: parsed.optionsEn?.A || "",
        B: parsed.optionsEn?.B || "",
        C: parsed.optionsEn?.C || "",
        D: parsed.optionsEn?.D || "",
      },
      optionsHi: {
        A: parsed.optionsHi?.A || "",
        B: parsed.optionsHi?.B || "",
        C: parsed.optionsHi?.C || "",
        D: parsed.optionsHi?.D || "",
      },
      ...reconcileExtractedAnswer(parsed.correctAnswer, parsed.solutionEn || parsed.solutionHi, parsed.optionsEn),
      solutionEn: formatSolutionSpacing(parsed.solutionEn || ""),
      solutionHi: formatSolutionSpacing(parsed.solutionHi || ""),
      hasFigure: Boolean(parsed.hasFigure) || (Array.isArray(parsed.figures) && parsed.figures.length > 0),
      figureCaption: parsed.figureCaption || undefined,
      figures: Array.isArray(parsed.figures)
        ? parsed.figures.filter(
            (f: any) => f && Array.isArray(f.box) && f.box.length === 4 && f.box.every((n: unknown) => typeof n === "number")
          )
        : [],
      subject: parsed.subject || (subjectContext as any) || "Physics",
      chapter: parsed.chapter || chapterContext || "General",
      topic: parsed.topic || topicContext || "Core Concept",
      subTopic: parsed.subTopic || undefined,
      difficulty: readDifficulty(parsed.difficulty),
      type: parsed.type || "SINGLE_CORRECT",
      ...readPyq(parsed),
      tags: ["NEET", "NCERT"],
      isBilingual: Boolean(parsed.statementEn && parsed.statementHi),
      confidence: Number(parsed.confidence) || 95,
      costEstimate,
    };
  });
}

/**
 * ALL-IN-ONE Text Ingestion Engine:
 * In a SINGLE API CALL, parses raw question text, generates missing NCERT translation,
 * provides correct answer, 4-step bilingual solution, and full taxonomy classification.
 */
export async function extractBilingualQuestionFromText({
  rawText,
  subjectContext,
  chapterContext,
  topicContext,
  allowedChapters,
}: {
  rawText: string;
  subjectContext?: string;
  chapterContext?: string;
  topicContext?: string;
  /** Ignored: difficulty is judged from the question. */
  difficultyContext?: string;
  allowedChapters?: string[];
}): Promise<ExtractedQuestionData> {
  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    });

    const contextInstruction = subjectContext
      ? `Curriculum context (a hint, the question decides): Subject: "${subjectContext}"${chapterContext ? `, Chapter: "${chapterContext}"` : ""}${topicContext ? `, Topic: "${topicContext}"` : ""}.`
      : "";

    const prompt = `You are the Master Question Ingestion Engine for NEET, JEE Main, and NCERT examinations (Atomic Pathshala).
${contextInstruction}

YOUR TASK (ALL-IN-ONE INGESTION IN A SINGLE RESPONSE):
1. PARSE QUESTION & TRANSLATE:
   - Extract English statement into "statementEn" and options into "optionsEn" { A, B, C, D }.
   - Extract Hindi statement into "statementHi" and options into "optionsHi" { A, B, C, D }.
   - If English only: Extract English AND generate authentic NCERT Hindi translation (Devanagari) for statementHi and optionsHi.
   - If Hindi only: Extract Hindi AND generate authentic NCERT English translation for statementEn and optionsEn.
   - If bilingual: Extract both with 1:1 option alignment.
   - Convert math and equations to standard LaTeX ($...$).
   - CHEMICAL STRUCTURES & BRANCHING: Preserve exact carbon chain connectivity and branch attachment points. Use KaTeX $\\text{NC}-\\underset{\\begin{subarray}{c}|\\\\[-1pt]\\text{CHO}\\end{subarray}}{\\overset{\\begin{subarray}{c}\\text{CH}_3\\\\[-1pt]|\\end{subarray}}{\\text{C}}}-\\text{CH}_2-\\text{CH}_2-\\text{COOH}$ or clean monospace alignment.

2. DEDUCE CORRECT ANSWER (decide this ONLY AFTER writing the full solution in step 3):
   - First work the question out in the solution (step 3). Then state the option your own working proves correct in "correctAnswer" (e.g. ["C"]). The solution's final "Answer:" line and "correctAnswer" MUST name the same option.
   - If you are NOT scientifically certain, leave "correctAnswer" as [] — do NOT guess and do NOT default to "A". An unverified answer must be left empty for the teacher to decide.

3. ${SOLUTION_FORMAT_RULES}

4. ${metadataInstructions(allowedChapters)}

Raw Text:
"""
${rawText}
"""

RETURN STRICT JSON SCHEMA:
{
  "statementEn": "...",
  "statementHi": "...",
  "optionsEn": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "optionsHi": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "solutionEn": "${SOLUTION_EXAMPLE_EN}",
  "solutionHi": "${SOLUTION_EXAMPLE_HI}",
  "correctAnswer": [],
  "subject": "Biology",
  "chapter": "Cell: The Unit of Life",
  "topic": "Cell Organelles",
  "subTopic": "Mitochondria",
  "difficulty": "EASY",
  "type": "SINGLE_CORRECT",
  "pyq": null
}`;

    const response = await model.generateContent(prompt);
    const text = response.response.text().trim();
    const cleanJson = text.replace(/^```json\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = parseAiJson<any>(cleanJson);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(text.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      statementEn: parsed.statementEn || "",
      statementHi: parsed.statementHi || "",
      optionsEn: {
        A: parsed.optionsEn?.A || "",
        B: parsed.optionsEn?.B || "",
        C: parsed.optionsEn?.C || "",
        D: parsed.optionsEn?.D || "",
      },
      optionsHi: {
        A: parsed.optionsHi?.A || "",
        B: parsed.optionsHi?.B || "",
        C: parsed.optionsHi?.C || "",
        D: parsed.optionsHi?.D || "",
      },
      ...reconcileExtractedAnswer(parsed.correctAnswer, parsed.solutionEn || parsed.solutionHi, parsed.optionsEn),
      solutionEn: formatSolutionSpacing(parsed.solutionEn || ""),
      solutionHi: formatSolutionSpacing(parsed.solutionHi || ""),
      hasFigure: false,
      subject: parsed.subject || (subjectContext as any) || "Biology",
      chapter: parsed.chapter || chapterContext || "General",
      topic: parsed.topic || topicContext || "Core Concept",
      subTopic: parsed.subTopic || undefined,
      difficulty: readDifficulty(parsed.difficulty),
      type: parsed.type || "SINGLE_CORRECT",
      ...readPyq(parsed),
      tags: ["NEET", "NCERT"],
      isBilingual: Boolean(parsed.statementEn && parsed.statementHi),
      confidence: 92,
      costEstimate,
    };
  });
}

/**
 * Subject-Aware Solution Generator conforming strictly to Physics, Chemistry, and Biology formats
 */
/**
 * Central Academic Solution Engine V2
 * Returns the strict Section 12 structured output contract alongside token cost estimate.
 */
export async function generateUnifiedSolutionV2(
  input: UnifiedSolutionInput
): Promise<UnifiedSolutionOutput & { costEstimate?: CostEstimateResult }> {
  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = buildUnifiedSolutionPrompt(input);
    const response = await model.generateContent(prompt);
    const rawText = response.response.text();
    const v2 = parseUnifiedSolutionResponse(rawText, input);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(rawText.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      ...v2,
      costEstimate,
    };
  });
}

export async function generateSubjectAwareSolution({
  subject,
  statementEn,
  statementHi,
  optionsEn,
  optionsHi,
  correctAnswer,
  userSelectedAnswer,
  userProvidedSolution,
  customInstruction,
  questionType,
  verifiedNcertContext,
  sourceModule,
}: {
  subject: string;
  statementEn: string;
  statementHi?: string;
  optionsEn: Record<string, string>;
  optionsHi?: Record<string, string>;
  correctAnswer?: string;
  userSelectedAnswer?: string;
  userProvidedSolution?: string;
  customInstruction?: string;
  questionType?: string;
  verifiedNcertContext?: string;
  sourceModule?: string;
}): Promise<{
  solutionEn: string;
  solutionHi: string;
  recommendedAnswer: string;
  answerMismatch: boolean;
  mismatchWarning?: string;
  costEstimate?: CostEstimateResult;
  v2?: UnifiedSolutionOutput;
}> {
  const { costEstimate, ...v2 } = await generateUnifiedSolutionV2({
    subject,
    statementEn,
    statementHi,
    optionsEn,
    optionsHi,
    questionType,
    suppliedAnswerKey: correctAnswer || userSelectedAnswer,
    verifiedNcertContext,
    userProvidedSolution,
    customInstruction,
    sourceModule,
  });

  // Never default to "A": an empty recommendedAnswer means the solver could not verify one.
  const recommended = (v2.correct_option || correctAnswer || "").toUpperCase();
  const userAns = (userSelectedAnswer || "").toUpperCase();
  const hasMismatch = Boolean(userAns && v2.correct_option && userAns !== recommended);

  return {
    solutionEn: v2.solution_en,
    solutionHi: v2.solution_hi,
    recommendedAnswer: recommended,
    answerMismatch: hasMismatch,
    mismatchWarning: hasMismatch
      ? `⚠ Answer mismatch: AI recommends Option (${recommended}), but you selected Option (${userAns}) — please verify.`
      : v2.validation_flags.length > 0
      ? v2.validation_flags.join(" | ")
      : undefined,
    costEstimate,
    v2,
  };
}

/**
 * Normalizes vertical spacing and sanitizes solutions ensuring clean double-newlines between sections
 * and maintaining ~1 line visual spacing between logical steps.
 */
export function formatSolutionSpacing(sol: string): string {
  if (!sol) return "";
  let formatted = sol.trim();

  // Normalize CRLF
  formatted = formatted.replace(/\r\n/g, "\n");

  // Clean and normalize canonical section linebreaks
  formatted = formatted.replace(/([^\n])\s*\n\s*(#{1,4}\s*(?:1[.)]?\s*)?(?:Correct\s*Answer|सही\s*उत्तर))/gi, "$1\n\n$2");
  formatted = formatted.replace(/([^\n])\s*\n\s*(#{1,4}\s*(?:2[.)]?\s*)?(?:Concept\s*(?:Used|Theory)?|प्रयुक्त\s*अवधारणा|सिद्धांत))/gi, "$1\n\n$2");
  formatted = formatted.replace(/([^\n])\s*\n\s*(#{1,4}\s*(?:3[.)]?\s*)?(?:Step-by-Step\s*(?:Solution)?|चरण-दर-चरण\s*हल|Solution|हल))/gi, "$1\n\n$2");
  formatted = formatted.replace(/([^\n])\s*\n\s*(#{1,4}\s*(?:4[.)]?\s*)?(?:Final\s*Answer|अंतिम\s*उत्तर))/gi, "$1\n\n$2");

  // Ensure ~1 line spacing before step markers
  formatted = formatted.replace(/([^\n])\s*\n\s*(Step\s*\d+|चरण\s*\d+|Case\s*\d+|स्थिति\s*\d+):/gi, "$1\n\n$2:");

  // Collapse excessive 3+ newlines into 2
  formatted = formatted.replace(/\n{3,}/g, "\n\n");

  return formatted.trim();
}

/**
 * CHECK TRANSLATION Action
 * Translates missing language or validates bilingual parity for Question + Options + Solution
 */
export async function checkAndTranslateQuestion({
  subject,
  statementEn,
  statementHi,
  optionsEn,
  optionsHi,
  solutionEn,
  solutionHi,
}: {
  subject: string;
  statementEn: string;
  statementHi?: string;
  optionsEn: Record<string, string>;
  optionsHi?: Record<string, string>;
  solutionEn?: string;
  solutionHi?: string;
}): Promise<{
  statementEn: string;
  statementHi: string;
  optionsEn: Record<string, string>;
  optionsHi: Record<string, string>;
  solutionEn: string;
  solutionHi: string;
  report: string;
  costEstimate?: CostEstimateResult;
}> {
  return executeGeminiInteractive(async (client, modelName, meta) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = `You are a Senior Bilingual Academic Translator for NCERT examinations (${subject || "Science"}).

Perform "CHECK TRANSLATION":
1. If English exists and Hindi is missing: Translate statementEn, optionsEn (A, B, C, D), and solutionEn into authentic NCERT Hindi (Devanagari script).
2. If Hindi exists and English is missing: Translate statementHi, optionsHi (A, B, C, D), and solutionHi into clear academic English.
3. If both exist: Check alignment. Correct any discrepancies so Hindi Option A matches English Option A, terminology matches, and LaTeX formulas ($...$, $$...$$) are preserved identically.
4. Never alter numerical values, constants, option ordering, chemical formulas, charges, reaction arrows (→, ⇌, ↔), Unicode subscripts/superscripts (₀-₉, ⁺, ⁻, ²⁺, etc.), HTML <sub>/<sup> tags, or markdown image references (![...](...)). Preserve all chemical structures and scientific notation verbatim.

Current Inputs:
Statement (En): "${statementEn || ""}"
Statement (Hi): "${statementHi || ""}"
Options (En): ${JSON.stringify(optionsEn || {})}
Options (Hi): ${JSON.stringify(optionsHi || {})}
Solution (En): "${solutionEn || ""}"
Solution (Hi): "${solutionHi || ""}"

RETURN STRICT JSON SCHEMA:
{
  "statementEn": "...",
  "statementHi": "...",
  "optionsEn": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "optionsHi": { "A": "...", "B": "...", "C": "...", "D": "..." },
  "solutionEn": "...",
  "solutionHi": "...",
  "report": "Summary of translations generated or parity verified"
}`;

    const response = await model.generateContent(prompt);
    const jsonStr = response.response.text().replace(/^```json\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = parseAiJson<any>(jsonStr);

    const usageMetadata = response.response.usageMetadata;
    const inputTokens = usageMetadata?.promptTokenCount || Math.ceil(prompt.length / 4);
    const outputTokens = usageMetadata?.candidatesTokenCount || Math.ceil(jsonStr.length / 4);
    const costEstimate = geminiKeyManager.calculateCost(inputTokens, outputTokens, meta.tier, meta.key);

    return {
      statementEn: parsed.statementEn || statementEn || "",
      statementHi: parsed.statementHi || statementHi || "",
      optionsEn: {
        A: parsed.optionsEn?.A || optionsEn?.A || "",
        B: parsed.optionsEn?.B || optionsEn?.B || "",
        C: parsed.optionsEn?.C || optionsEn?.C || "",
        D: parsed.optionsEn?.D || optionsEn?.D || "",
      },
      optionsHi: {
        A: parsed.optionsHi?.A || optionsHi?.A || "",
        B: parsed.optionsHi?.B || optionsHi?.B || "",
        C: parsed.optionsHi?.C || optionsHi?.C || "",
        D: parsed.optionsHi?.D || optionsHi?.D || "",
      },
      solutionEn: parsed.solutionEn || solutionEn || "",
      solutionHi: parsed.solutionHi || solutionHi || "",
      report: parsed.report || "Translation checked and aligned successfully.",
      costEstimate,
    };
  });
}

/**
 * Legacy translation helper wrapper
 */
export async function translateQuestionContent({
  text,
  targetLang = "HINDI",
  subject = "Science",
}: {
  text: string;
  targetLang?: string;
  subject?: string;
}): Promise<string> {
  const isTargetHindi = targetLang.toUpperCase() === "HINDI";
  const res = await checkAndTranslateQuestion({
    subject: subject || "Science",
    statementEn: isTargetHindi ? text : "",
    statementHi: isTargetHindi ? "" : text,
    optionsEn: { A: "", B: "", C: "", D: "" },
    optionsHi: { A: "", B: "", C: "", D: "" },
  });
  return isTargetHindi ? res.statementHi : res.statementEn;
}

/**
 * Legacy expanded solution generator wrapper
 */
export async function generateExpandedSolution(payload: any): Promise<any> {
  return generateSubjectAwareSolution({
    subject: payload.subject || "Biology",
    statementEn: payload.statementEn || payload.statement || "",
    statementHi: payload.statementHi || "",
    optionsEn: payload.optionsEn || payload.options || {},
    optionsHi: payload.optionsHi || {},
    correctAnswer: payload.correctAnswer || "",
  });
}

export interface ClassifiedQuestionMetadata {
  subject: string;
  chapter: string;
  topic: string;
  subTopic: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  questionType: string;
  pyqYear: number | null;
}

/**
 * Classifies Subject, NCERT Chapter, Topic, Sub-Topic, Difficulty, Question Type,
 * and explicit PYQ Year (only if explicitly printed in the text — never fabricated).
 */
export async function classifyQuestionMetadata(input: {
  statement: string;
  options?: Record<string, string>;
  subjectHint?: string;
  chapterHint?: string;
}): Promise<ClassifiedQuestionMetadata> {
  const { canonicalChapter } = await import("@/lib/academic/canonical-chapter");
  const { detectNeetQuestionType } = await import("@/lib/questions/neet-question-classifier");
  const detectedType = detectNeetQuestionType(input.statement, input.options);

  return executeGeminiInteractive(async (client, modelName) => {
    const model = client.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    });

    const prompt = `You are a Senior NEET/JEE NCERT Syllabus Taxonomist.
Classify the following question accurately using standard NCERT Class 11/12 taxonomy.

Question: "${input.statement}"
Options: ${JSON.stringify(input.options || {})}
Subject hint: "${input.subjectHint || ""}"
Chapter hint: "${input.chapterHint || ""}"

Rules:
- "subject": one of "Physics", "Chemistry", "Biology", "Mathematics".
- "chapter": exact standard NCERT chapter name.
- "topic": specific NCERT topic within the chapter (never generic like "General").
- "subTopic": specific sub-topic within that topic.
- "difficulty": "EASY", "MEDIUM", or "HARD".
- "questionType": one of "SINGLE_CORRECT", "MULTIPLE_CORRECT", "STATEMENT_BASED", "ASSERTION_REASON", "MATCH_COLUMN", "INTEGER", "NUMERICAL".
- "pyqYear": integer year (e.g. 2021) ONLY if an exam year is explicitly written in the question text; otherwise null. NEVER guess or use the current year.

Return STRICT JSON:
{
  "subject": "...",
  "chapter": "...",
  "topic": "...",
  "subTopic": "...",
  "difficulty": "MEDIUM",
  "questionType": "SINGLE_CORRECT",
  "pyqYear": null
}`;

    const res = await model.generateContent(prompt);
    const jsonStr = res.response.text().replace(/^```json\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = parseAiJson<Partial<ClassifiedQuestionMetadata>>(jsonStr);

    const subject = parsed.subject || input.subjectHint || "Biology";
    const rawChapter = parsed.chapter || input.chapterHint || "";
    const std = canonicalChapter(subject, rawChapter);
    const diff = String(parsed.difficulty || "MEDIUM").toUpperCase();
    const difficulty: "EASY" | "MEDIUM" | "HARD" =
      diff === "EASY" ? "EASY" : diff === "HARD" ? "HARD" : "MEDIUM";
    const yearNum = typeof parsed.pyqYear === "number" && parsed.pyqYear >= 1980 && parsed.pyqYear <= 2030 ? parsed.pyqYear : null;

    return {
      subject,
      chapter: std?.chapter || rawChapter || "General",
      topic: (parsed.topic || std?.topicHint || "Core Concept").trim(),
      subTopic: (parsed.subTopic || parsed.topic || "Core Concept").trim(),
      difficulty,
      questionType: detectedType.detectedType || parsed.questionType || "SINGLE_CORRECT",
      pyqYear: yearNum,
    };
  });
}
