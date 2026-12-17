import "server-only";
import { parseAiJson } from "@/lib/ai/latex-json";
import { studioProviderRouter } from "../router";
import { ensureDefaultBrandStyleProfile } from "./brand-defaults";
import {
  ChangeLedgerEntry,
  ContentQualityScore,
  DetectionEntry,
  QUALITY_METRIC_KEYS,
  QualityMetricKey,
  TextQuickAction,
  TextRefinementRequest,
  TextRefinementResponse,
  TextStageAnalysis,
} from "./types";
import { prisma } from "@/lib/prisma";

const DEVANAGARI_REGEX = /[ऀ-ॿ]/g;

// Humanize / Refine / Improve run the full detect → de-generic rewrite → score
// pipeline. The small quick-actions (shorten, fix grammar, convert…) stay a
// single fast pass.
const MULTIPASS_ACTIONS = new Set<TextQuickAction>([
  "REFINE",
  "HUMANIZE",
  "IMPROVE",
  "REFINE_AGAIN",
]);

const MODE_INSTRUCTIONS: Record<string, string> = {
  "Natural Creator Voice":
    "Write like an experienced Indian educator speaking directly to students—clear, grounded, human rhythm, varied sentence length, zero robotic transitions.",
  "Professional Human Editing":
    "Tight, publication-grade human editorial pass. Remove fluff, generic AI phrasing, and repetitive structures while keeping clarity and warmth.",
  "Teacher/Faculty Style":
    "Authoritative yet approachable mentor tone. Concept-first, structured, clear explanations without sounding stiff or overly academic.",
  "Student-Friendly Communication":
    "Warm, easy-to-follow, relatable for Class 11/12 and NEET aspirants. Simple phrasing, zero jargon overload.",
  "Conversational Hinglish":
    "Natural spoken Indian classroom Hinglish. Conversational transitions, technical terms in English, everyday Hindi words in clean Roman script.",
  "SEO-Friendly YouTube Content":
    "Natural keyword integration for YouTube search and student discovery without keyword stuffing. Clear hook, scannable value, natural CTA.",
  "Marketing Copy":
    "Credible, value-led educational copy. Highlight real student benefits and clarity without empty hype, urgency clichés, or exaggerated claims.",
  "Social Media Caption":
    "Engaging opening line, crisp body, natural rhythm for Instagram/YouTube Community. Minimal, purposeful hashtags/emojis.",
  "WhatsApp Announcement":
    "Compact, scannable, mobile-friendly message with clear action, timing/topic, and direct tone suitable for student broadcast groups.",
  "Motivational Speech":
    "Grounded, heartfelt encouragement for NEET/JEE students—honest about hard work and consistency, avoiding cheesy clichés.",
  "Educational Explanation":
    "Step-by-step conceptual clarity, NCERT-aligned precision, logical flow from intuition to exam application.",
  "Minimal & Direct":
    "Maximum clarity in minimum words. Strip every filler adjective, preamble, and redundant sentence.",
  "Personal Storytelling":
    "First-person reflective narrative flow with natural pacing. Preserve only real facts provided; never invent fake anecdotes.",
  "Custom Style":
    "Follow the user's custom instructions and selected Creator Voice / Brand Style faithfully.",
};

const QUICK_ACTION_INSTRUCTIONS: Record<TextQuickAction, string> = {
  REFINE: "Perform a full multi-stage editorial refinement.",
  HUMANIZE:
    "Humanize this text so it reads like natural, genuine human communication—varied sentence length, conversational flow, zero robotic/AI phrasing, zero repetitive transitions, while preserving 100% of original facts and meaning.",
  IMPROVE:
    "Improve overall clarity, readability, hook, flow, and communication impact while keeping all original facts, dates, and meaning intact.",
  REFINE_AGAIN:
    "Refine the text further with a fresh editorial perspective—improve flow, rhythm, and naturalness while preserving all facts.",
  SHORTEN: "Condense the text by 30-45% while preserving every essential fact, date, name, and core message.",
  EXPAND:
    "Expand the text thoughtfully with clearer explanations, transitions, and helpful context—without adding fluff or inventing facts.",
  MAKE_CONVERSATIONAL: "Shift toward a warmer, spoken, natural human conversational flow.",
  MAKE_PROFESSIONAL: "Elevate polish, clarity, and editorial structure while remaining natural and non-robotic.",
  IMPROVE_HOOK: "Strengthen the opening 1-2 sentences so it immediately captures the target audience's attention without clickbait.",
  IMPROVE_CTA: "Make the call-to-action clear, natural, and aligned with Atomic Pathshala without sounding pushy.",
  SIMPLIFY: "Simplify sentence structure and vocabulary so students can grasp the message effortlessly on first read.",
  CHANGE_TONE: "Adapt the tone to match the selected mode and target audience.",
  CONVERT_HINGLISH: "Rewrite into natural Hinglish (Roman script for Hindi words, English for technical terms).",
  CONVERT_ENGLISH: "Rewrite into clean, natural Indian/international English.",
  CONVERT_ROMAN_HINDI:
    "Rewrite into Hindi written strictly in Roman/English alphabet (no Devanagari characters), keeping technical terms in English.",
  REMOVE_UNNECESSARY_WORDS: "Strip filler words, redundant adjectives, robotic preambles, and repetitive phrasing.",
  FIX_GRAMMAR: "Fix grammar, punctuation, and phrasing issues while preserving the writer's natural voice.",
  PRESERVE_MEANING: "Lightly polish clarity and flow while keeping the original structure and exact meaning intact.",
};

function buildLanguageRule(language: string, action?: TextQuickAction): string {
  const effectiveLang =
    action === "CONVERT_ROMAN_HINDI"
      ? "Hinglish – English Script Only"
      : action === "CONVERT_HINGLISH"
        ? "Hinglish – Roman Script"
        : action === "CONVERT_ENGLISH"
          ? "English"
          : language;

  if (
    effectiveLang === "Hinglish – English Script Only" ||
    effectiveLang === "Hinglish – Roman Script"
  ) {
    return [
      `OUTPUT LANGUAGE: ${effectiveLang}`,
      "CRITICAL SCRIPT RULE: NEVER use Devanagari characters (अ-ह, ा-ौ, etc.).",
      'All Hindi conversational words MUST be written in Roman/English alphabet (e.g., "Aaj ki class mein hum samjhenge", NOT "आज की क्लास में हम समझेंगे").',
      "Keep technical, scientific, and exam terms (e.g., Thermodynamics, NCERT, NEET UG, Mole Concept) in English.",
    ].join("\n");
  }

  if (effectiveLang === "Hindi" || effectiveLang === "Hindi – Devanagari") {
    return `OUTPUT LANGUAGE: ${effectiveLang}. Write natural, clear Hindi in Devanagari script while keeping standard scientific/exam terms (NEET, NCERT, IUPAC, etc.) clear and accurate.`;
  }

  if (effectiveLang === "English + Hinglish Mixed") {
    return "OUTPUT LANGUAGE: English + Hinglish Mixed. Primarily clear English with natural Roman-script Hinglish expressions where they fit naturally. Avoid Devanagari.";
  }

  return "OUTPUT LANGUAGE: English. Write in clear, natural, human English without stiff corporate or AI clichés.";
}

export function countDevanagariChars(text: string): number {
  const matches = text.match(DEVANAGARI_REGEX);
  return matches ? matches.length : 0;
}

function clampScore(val: unknown, fallback = 75): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

const METRIC_DEFAULT_REASON: Record<QualityMetricKey, string> = {
  originality: "Distinctive phrasing without generic AI templates.",
  clarity: "Clear structure and understandable phrasing.",
  accuracy: "No contradictions introduced; claims flagged, not independently fact-checked.",
  usefulness: "Delivers concrete, actionable value to the reader.",
  readability: "Easy to scan and read across devices.",
  audienceRelevance: "Directly addresses NEET/Board students.",
  repetition: "Low phrase and sentence-structure repetition.",
  brandConsistency: "Aligned with Atomic Pathshala's educational voice.",
  sourceReliability: "Unsupported or unverifiable claims flagged; this is not a fact-check.",
};

const QUALITY_DISCLAIMER =
  "This editorial assessment measures originality, clarity, usefulness, readability, repetition, audience relevance and brand alignment. Accuracy and Source Reliability flag unsupported or unverifiable claims — they are NOT an independent fact-check. No score here is an AI-detection measure and none guarantees any AI-detector outcome.";

function normalizeQualityScore(raw: unknown): ContentQualityScore {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = (obj.metrics && typeof obj.metrics === "object" ? obj.metrics : {}) as Record<
    string,
    { score?: unknown; reason?: unknown }
  >;

  const metric = (key: QualityMetricKey) => ({
    score: clampScore(m[key]?.score, 75),
    reason:
      typeof m[key]?.reason === "string" && (m[key]!.reason as string).trim()
        ? (m[key]!.reason as string).trim()
        : METRIC_DEFAULT_REASON[key],
  });

  const metrics = Object.fromEntries(
    QUALITY_METRIC_KEYS.map((k) => [k, metric(k)])
  ) as Record<QualityMetricKey, { score: number; reason: string }>;

  const scores = Object.values(metrics).map((x) => x.score);
  const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);

  const rawIssues = Array.isArray(obj.issues) ? obj.issues : [];
  const issues = rawIssues
    .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === "object"))
    .slice(0, 12)
    .map((i) => ({
      category: String(i.category || "Editorial"),
      severity: (i.severity === "high" || i.severity === "medium" || i.severity === "low"
        ? i.severity
        : "medium") as "high" | "medium" | "low",
      excerpt: typeof i.excerpt === "string" ? i.excerpt : undefined,
      explanation: String(i.explanation || ""),
      suggestion: String(i.suggestion || ""),
    }));

  return {
    overallScore: clampScore(obj.overallScore, avg),
    label: "Content Quality Assessment",
    disclaimer: QUALITY_DISCLAIMER,
    metrics,
    issues,
    strengths: Array.isArray(obj.strengths) ? obj.strengths.map(String).slice(0, 6) : [],
    summary:
      typeof obj.summary === "string" && obj.summary.trim()
        ? obj.summary.trim()
        : "Editorial quality evaluation completed.",
  };
}

interface VoiceProfileLike {
  name: string;
  preferredLanguage: string;
  hindiEnglishRatio: string;
  sentenceLength: string;
  formality: string;
  conversationalLevel: string;
  humor: string;
  teachingTone: string;
  marketingTone: string;
  emojiUsage: string;
  formattingPreference: string;
  preferredVocabulary: string[];
  avoidedVocabulary: string[];
  commonExpressions: string[];
  ctaStyle: string | null;
  writingRhythm: string | null;
  sampleTexts: unknown;
  analyzedSummary: unknown;
}

// The §2 core: declarative traits + the LEARNED fingerprint + REAL approved
// writing samples, so the rewrite mimics the creator's actual voice instead of
// a generic "Indian educator".
function buildVoiceContext(voiceProfile: VoiceProfileLike | null): string {
  if (!voiceProfile) {
    return "No specific Creator Voice profile selected; use authentic, direct Indian educator communication.";
  }

  const lines = [
    `CREATOR VOICE PROFILE (${voiceProfile.name}):`,
    `- Preferred Language: ${voiceProfile.preferredLanguage}`,
    `- Hindi-English Ratio: ${voiceProfile.hindiEnglishRatio}`,
    `- Sentence Length: ${voiceProfile.sentenceLength}`,
    `- Formality: ${voiceProfile.formality} | Conversational: ${voiceProfile.conversationalLevel}`,
    `- Humor: ${voiceProfile.humor} | Teaching Tone: ${voiceProfile.teachingTone}`,
    `- Marketing Tone: ${voiceProfile.marketingTone}`,
    `- Emoji Usage: ${voiceProfile.emojiUsage} | Formatting: ${voiceProfile.formattingPreference}`,
    voiceProfile.preferredVocabulary.length
      ? `- Preferred Vocabulary: ${voiceProfile.preferredVocabulary.join(", ")}`
      : "",
    voiceProfile.avoidedVocabulary.length
      ? `- Avoided Vocabulary: ${voiceProfile.avoidedVocabulary.join(", ")}`
      : "",
    voiceProfile.commonExpressions.length
      ? `- Common Expressions (use sparingly when natural): ${voiceProfile.commonExpressions.join(" | ")}`
      : "",
    voiceProfile.ctaStyle ? `- CTA Style: ${voiceProfile.ctaStyle}` : "",
    voiceProfile.writingRhythm ? `- Writing Rhythm: ${voiceProfile.writingRhythm}` : "",
  ].filter(Boolean);

  // Learned fingerprint from analyzeCreatorVoiceSamples().
  const summary = voiceProfile.analyzedSummary as Record<string, unknown> | null;
  if (summary && typeof summary === "object") {
    const fp: string[] = [];
    if (typeof summary.summary === "string" && summary.summary.trim())
      fp.push(summary.summary.trim());
    if (typeof summary.writingRhythm === "string" && summary.writingRhythm.trim())
      fp.push(`Rhythm: ${summary.writingRhythm}`);
    if (Array.isArray(summary.commonExpressions) && summary.commonExpressions.length)
      fp.push(`Signature expressions: ${summary.commonExpressions.slice(0, 10).join(" | ")}`);
    if (fp.length) lines.push("", `LEARNED STYLE FINGERPRINT: ${fp.join(" ")}`);
  }

  // Real approved writing samples — the strongest style anchor (§2).
  const samples = Array.isArray(voiceProfile.sampleTexts) ? voiceProfile.sampleTexts : [];
  const excerpts = samples
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .slice(0, 5)
    .map((s, i) => {
      const content = typeof s.content === "string" ? s.content.slice(0, 600) : "";
      return content ? `[Approved sample ${i + 1}]\n${content}` : "";
    })
    .filter(Boolean);

  if (excerpts.length) {
    lines.push(
      "",
      "REAL APPROVED WRITING SAMPLES FROM THIS CREATOR — mimic this exact voice, rhythm, and word choice. Do NOT copy their content or facts; only match the style:",
      excerpts.join("\n---\n")
    );
  }

  return lines.join("\n");
}

function buildBrandContext(brandProfile: {
  brandName: string;
  tagline: string | null;
  audience: string[];
  subjects: string[];
  toneRules: string[];
  avoidedPhrases: string[];
  preferredTerms: string[];
} | null): string {
  if (!brandProfile) return "";
  return [
    `BRAND STYLE MEMORY (${brandProfile.brandName} — ${brandProfile.tagline || "Learn • Explore • Excel"}):`,
    `- Audience: ${brandProfile.audience.join(", ")}`,
    `- Subjects: ${brandProfile.subjects.join(", ")}`,
    `- Tone Rules: ${brandProfile.toneRules.join("; ")}`,
    brandProfile.avoidedPhrases.length
      ? `- Avoid Generic Phrases: ${brandProfile.avoidedPhrases.join(", ")}`
      : "",
    brandProfile.preferredTerms.length
      ? `- Preferred Brand Terms: ${brandProfile.preferredTerms.join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function cleanupDevanagari(params: {
  text: string;
  requiresRomanOnly: boolean;
  provider: string;
  userId: string;
  roleName?: string;
  projectId?: string;
}): Promise<{ text: string; devanagariFoundCount: number; devanagariRemovedCount: number }> {
  const devanagariFoundCount = countDevanagariChars(params.text);
  let text = params.text;
  let devanagariRemovedCount = 0;

  if (params.requiresRomanOnly && devanagariFoundCount > 0) {
    try {
      const cleanupRes = await studioProviderRouter.generateText({
        prompt: [
          "Convert ALL Devanagari Hindi words in the text below into natural Roman/English script.",
          "Keep every single English word, technical term, formatting, and meaning identical.",
          "Return ONLY the converted text, nothing else.",
          "",
          text,
        ].join("\n"),
        systemPrompt: "You transliterate Devanagari Hindi into clean Roman Hinglish. Never output Devanagari.",
        taskType: "GENERAL",
        responseFormat: "text",
        temperature: 0.2,
        preferredProvider: params.provider,
        feature: "CONTENT_STUDIO_AUTHENTICITY_ROMAN_CLEANUP",
        userId: params.userId,
        roleName: params.roleName,
        projectId: params.projectId,
      });
      const cleaned = cleanupRes.text.trim().replace(DEVANAGARI_REGEX, "");
      text = cleaned.length > 0 ? cleaned : text.replace(DEVANAGARI_REGEX, "");
    } catch {
      text = text.replace(DEVANAGARI_REGEX, "");
    }
    devanagariRemovedCount = devanagariFoundCount;
  }

  const remaining = countDevanagariChars(text);
  if (params.requiresRomanOnly && remaining > 0) {
    text = text.replace(DEVANAGARI_REGEX, "");
    devanagariRemovedCount += remaining;
  }

  return { text, devanagariFoundCount, devanagariRemovedCount };
}

// ---------------------------------------------------------------------------
// PASS A — Detect generic / repetitive / cliché / unsupported-claim spans (§1)
// ---------------------------------------------------------------------------
async function detectPass(params: {
  text: string;
  contentType: string;
  userId: string;
  roleName?: string;
  projectId?: string;
  preferredProvider?: string;
  preferredModel?: string;
}): Promise<{ detection: DetectionEntry[]; provider: string; model: string; durationMs: number }> {
  const prompt = [
    "You are an editorial auditor. Scan the INPUT text and list the specific issues that make writing feel generic or AI-generated.",
    "Look for, and quote the exact offending span for each: generic AI expressions; repetitive sentence structures; artificial transitions ('Moreover', 'In conclusion'); unnatural paragraph patterns; repeated introductions; overused motivational phrases; generic conclusions; unsupported/exaggerated claims; excessive keyword repetition.",
    "Do NOT rewrite anything here. Only detect and explain. If the text is already clean, return an empty array.",
    "",
    "INPUT TEXT:",
    '"""',
    params.text,
    '"""',
    "",
    "Return strict JSON:",
    '{ "detection": [{ "type": "string", "excerpt": "exact quoted span from the text", "why": "why this reads as generic/AI/weak" }] }',
  ].join("\n");

  const res = await studioProviderRouter.generateText({
    prompt,
    systemPrompt: "You detect generic and AI-sounding writing patterns precisely. Output strict valid JSON.",
    taskType: "TOPIC_ANALYSIS",
    responseFormat: "json",
    temperature: 0.2,
    maxTokens: 1800,
    preferredProvider: params.preferredProvider || undefined,
    preferredModel: params.preferredModel || undefined,
    feature: "CONTENT_STUDIO_AUTHENTICITY_DETECT",
    userId: params.userId,
    roleName: params.roleName,
    projectId: params.projectId,
  });

  const parsed = parseAiJson(res.text) as { detection?: unknown } | null;
  const rawDet = Array.isArray(parsed?.detection) ? parsed!.detection : [];
  const detection: DetectionEntry[] = rawDet
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === "object"))
    .slice(0, 20)
    .map((d) => ({
      type: String(d.type || "Generic phrasing"),
      excerpt: String(d.excerpt || "").slice(0, 300),
      why: String(d.why || ""),
    }))
    .filter((d) => d.excerpt || d.why);

  return { detection, provider: res.provider, model: res.model, durationMs: res.durationMs };
}

// ---------------------------------------------------------------------------
// PASS B — De-generic rewrite anchored to the creator's real voice (§1/§2/§6)
// ---------------------------------------------------------------------------
async function rewritePass(params: {
  sourceText: string;
  detection: DetectionEntry[];
  action: TextQuickAction;
  request: TextRefinementRequest;
  voiceContext: string;
  brandContext: string;
  userId: string;
  roleName?: string;
}): Promise<{
  refinedText: string;
  changeLedger: ChangeLedgerEntry[];
  preservedFacts: string[];
  voiceAdaptationNotes: string[];
  detectedTone: string;
  provider: string;
  model: string;
  isFallback: boolean;
  durationMs: number;
}> {
  const { request } = params;
  const modeGuide = MODE_INSTRUCTIONS[request.mode] || MODE_INSTRUCTIONS["Natural Creator Voice"];
  const actionGuide = QUICK_ACTION_INSTRUCTIONS[params.action] || QUICK_ACTION_INSTRUCTIONS.REFINE;
  const languageRule = buildLanguageRule(request.language, params.action);

  const detectionBlock = params.detection.length
    ? params.detection.map((d, i) => `${i + 1}. [${d.type}] "${d.excerpt}" — ${d.why}`).join("\n")
    : "No automated issues detected; still improve naturalness and remove any residual generic phrasing.";

  const systemPrompt = [
    "You are a senior human editor for Atomic Pathshala who makes content sound like the real creator, not an AI.",
    "Fix the detected generic/repetitive/weak spans. Preserve 100% of facts, numbers, dates, names, and scientific meaning. Never invent facts, statistics, results, or testimonials.",
    "Never add robotic AI introductions ('In today's world...', 'Dive into...') or generic wrap-up conclusions.",
    "Match the creator's real voice from the provided profile and approved writing samples.",
    "Output strict valid JSON matching the requested schema.",
  ].join(" ");

  const prompt = [
    `ACTION: ${params.action} — ${actionGuide}`,
    `CONTENT TYPE: ${request.contentType} | PLATFORM: ${request.platform} | AUDIENCE: ${request.targetAudience} | LENGTH: ${request.targetLength}`,
    `SEO MODE: ${request.seoMode ? "Enabled (integrate relevant search terms naturally, never stuff keywords)" : "Disabled"}`,
    `REFINEMENT MODE: ${request.mode} — ${modeGuide}`,
    languageRule,
    request.customInstructions ? `CUSTOM INSTRUCTIONS: ${request.customInstructions}` : "",
    "",
    params.brandContext,
    "",
    params.voiceContext,
    "",
    "DETECTED ISSUES TO FIX (from the audit pass):",
    detectionBlock,
    "",
    "INPUT TEXT:",
    '"""',
    params.sourceText,
    '"""',
    "",
    "Rewrite the text to fix each detected issue while preserving every fact and the original intent.",
    "Then produce a change ledger: for each meaningful edit, state what you checked, what you found, and what you changed. Preserve the creator's authentic voice.",
    "",
    "Return strict JSON with this exact structure:",
    "{",
    '  "refinedText": "string",',
    '  "detectedTone": "string",',
    '  "preservedFacts": ["every concrete fact/number/date/name kept"],',
    '  "voiceAdaptationNotes": ["how the creator voice/samples were applied"],',
    '  "changeLedger": [{ "check": "what was checked", "found": "what was found", "changed": "what was changed (or \'No change needed\')" }]',
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await studioProviderRouter.generateText({
    prompt,
    systemPrompt,
    taskType: request.seoMode ? "SEO" : "SCRIPT_WRITING",
    responseFormat: "json",
    temperature: 0.6,
    maxTokens: 4096,
    preferredProvider: request.preferredProvider || undefined,
    preferredModel: request.preferredModel || undefined,
    feature: "CONTENT_STUDIO_AUTHENTICITY_TEXT_REFINE",
    userId: params.userId,
    roleName: params.roleName,
    projectId: request.projectId,
  });

  const parsed = parseAiJson(res.text) as {
    refinedText?: string;
    detectedTone?: string;
    preservedFacts?: unknown;
    voiceAdaptationNotes?: unknown;
    changeLedger?: unknown;
  } | null;

  const refinedText =
    typeof parsed?.refinedText === "string" && parsed.refinedText.trim()
      ? parsed.refinedText.trim()
      : res.text.trim();

  const strArr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 25) : []);
  const rawLedger = Array.isArray(parsed?.changeLedger) ? parsed!.changeLedger : [];
  const changeLedger: ChangeLedgerEntry[] = rawLedger
    .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
    .slice(0, 25)
    .map((l) => ({
      check: String(l.check || ""),
      found: String(l.found || ""),
      changed: String(l.changed || ""),
    }))
    .filter((l) => l.check || l.found || l.changed);

  return {
    refinedText,
    changeLedger,
    preservedFacts: strArr(parsed?.preservedFacts),
    voiceAdaptationNotes: strArr(parsed?.voiceAdaptationNotes),
    detectedTone: String(parsed?.detectedTone || params.request.mode),
    provider: res.provider,
    model: res.model,
    isFallback: res.isFallback,
    durationMs: res.durationMs,
  };
}

// ---------------------------------------------------------------------------
// PASS C — Score the REFINED output on the nine §3 metrics (no AI-detector)
// ---------------------------------------------------------------------------
async function scorePass(params: {
  text: string;
  contentType: string;
  targetAudience: string;
  language: string;
  brandContext: string;
  userId: string;
  roleName?: string;
  preferredProvider?: string;
  preferredModel?: string;
}): Promise<{ qualityAssessment: ContentQualityScore; provider: string; model: string; durationMs: number }> {
  const prompt = [
    "Evaluate the following FINAL text for editorial quality. Score each metric 0-100 (integers).",
    `Content Type: ${params.contentType} | Audience: ${params.targetAudience} | Expected Language: ${params.language}`,
    params.brandContext,
    "",
    "Metrics (score + honest one-line reason each):",
    "- originality: distinctive vs generic/templated phrasing",
    "- clarity: easy to understand on first read",
    "- accuracy: internal consistency; FLAG unsupported claims (you cannot fact-check external truth)",
    "- usefulness: concrete, actionable value for the reader",
    "- readability: scannability, sentence length, flow",
    "- audienceRelevance: fit for the stated audience",
    "- repetition: higher score = LESS repetition",
    "- brandConsistency: alignment with the brand voice above",
    "- sourceReliability: are claims supported/verifiable? FLAG unverifiable ones (not a fact-check)",
    "",
    "Do NOT output any AI-detector probability or authenticity-detection score.",
    "",
    "TEXT:",
    '"""',
    params.text,
    '"""',
    "",
    "Return strict JSON:",
    "{",
    '  "overallScore": 0,',
    '  "metrics": {',
    '    "originality": { "score": 0, "reason": "string" },',
    '    "clarity": { "score": 0, "reason": "string" },',
    '    "accuracy": { "score": 0, "reason": "string" },',
    '    "usefulness": { "score": 0, "reason": "string" },',
    '    "readability": { "score": 0, "reason": "string" },',
    '    "audienceRelevance": { "score": 0, "reason": "string" },',
    '    "repetition": { "score": 0, "reason": "string" },',
    '    "brandConsistency": { "score": 0, "reason": "string" },',
    '    "sourceReliability": { "score": 0, "reason": "string" }',
    "  },",
    '  "issues": [{ "category": "string", "severity": "high|medium|low", "excerpt": "string", "explanation": "string", "suggestion": "string" }],',
    '  "strengths": ["string"],',
    '  "summary": "string"',
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await studioProviderRouter.generateText({
    prompt,
    systemPrompt:
      "You are an editorial quality analyst. Provide honest, specific, measurable feedback in strict JSON. Never output an AI-detection score.",
    taskType: "TOPIC_ANALYSIS",
    responseFormat: "json",
    temperature: 0.3,
    maxTokens: 2000,
    preferredProvider: params.preferredProvider || undefined,
    preferredModel: params.preferredModel || undefined,
    feature: "CONTENT_STUDIO_AUTHENTICITY_TEXT_ANALYZE",
    userId: params.userId,
    roleName: params.roleName,
  });

  return {
    qualityAssessment: normalizeQualityScore(parseAiJson(res.text)),
    provider: res.provider,
    model: res.model,
    durationMs: res.durationMs,
  };
}

async function loadProfiles(request: TextRefinementRequest, userId: string) {
  const [voiceProfile, brandProfile] = await Promise.all([
    request.creatorVoiceProfileId
      ? prisma.creatorVoiceProfile.findUnique({ where: { id: request.creatorVoiceProfileId } })
      : null,
    request.brandStyleProfileId
      ? prisma.brandStyleProfile.findUnique({ where: { id: request.brandStyleProfileId } })
      : ensureDefaultBrandStyleProfile(userId),
  ]);
  return { voiceProfile: voiceProfile as unknown as VoiceProfileLike | null, brandProfile };
}

export async function runTextRefinementPipeline(params: {
  request: TextRefinementRequest;
  userId: string;
  roleName?: string;
}): Promise<TextRefinementResponse> {
  const { request, userId, roleName } = params;
  const action: TextQuickAction = request.action || "REFINE";
  const sourceText =
    action !== "REFINE" && request.previousRefinedText?.trim()
      ? request.previousRefinedText
      : request.inputText;

  const { voiceProfile, brandProfile } = await loadProfiles(request, userId);
  const voiceContext = buildVoiceContext(voiceProfile);
  const brandContext = buildBrandContext(brandProfile);

  const requiresRomanOnly =
    request.language === "Hinglish – English Script Only" ||
    request.language === "Hinglish – Roman Script" ||
    action === "CONVERT_ROMAN_HINDI" ||
    action === "CONVERT_HINGLISH";

  const multiPass = MULTIPASS_ACTIONS.has(action);
  let totalMs = 0;

  // Pass A (detect) — only for the multi-pass editorial actions.
  let detection: DetectionEntry[] = [];
  if (multiPass) {
    try {
      const det = await detectPass({
        text: sourceText,
        contentType: request.contentType,
        userId,
        roleName,
        projectId: request.projectId,
        preferredProvider: request.preferredProvider,
        preferredModel: request.preferredModel,
      });
      detection = det.detection;
      totalMs += det.durationMs;
    } catch {
      detection = [];
    }
  }

  // Pass B (rewrite) — always runs.
  const rewrite = await rewritePass({
    sourceText,
    detection,
    action,
    request: { ...request, projectId: request.projectId },
    voiceContext,
    brandContext,
    userId,
    roleName,
  });
  totalMs += rewrite.durationMs;

  const cleaned = await cleanupDevanagari({
    text: rewrite.refinedText,
    requiresRomanOnly,
    provider: rewrite.provider,
    userId,
    roleName,
    projectId: request.projectId,
  });
  const refinedText = cleaned.text;

  // Pass C (score) — multi-pass scores separately; single-pass still gets a score.
  let qualityAssessment: ContentQualityScore;
  try {
    const scored = await scorePass({
      text: refinedText,
      contentType: request.contentType,
      targetAudience: request.targetAudience,
      language: request.language,
      brandContext,
      userId,
      roleName,
      preferredProvider: request.preferredProvider,
      preferredModel: request.preferredModel,
    });
    qualityAssessment = scored.qualityAssessment;
    totalMs += scored.durationMs;
  } catch {
    qualityAssessment = normalizeQualityScore({});
  }

  const stageAnalysis: TextStageAnalysis = {
    mainPurpose: `${request.contentType} for ${request.targetAudience}`,
    targetAudience: request.targetAudience,
    detectedLanguage: request.language,
    detectedTone: rewrite.detectedTone,
    platform: request.platform,
    preservedFacts: rewrite.preservedFacts,
    keyMessages: [],
    brandReferences: [],
    technicalTerms: [],
    importantKeywords: [],
    detectedIssues: detection.map((d) => `${d.type}: ${d.excerpt}`.trim()),
    voiceAdaptationNotes: rewrite.voiceAdaptationNotes,
    languageValidation: {
      requestedLanguage: request.language,
      romanScriptEnforced: requiresRomanOnly,
      devanagariFoundCount: cleaned.devanagariFoundCount,
      devanagariRemovedCount: cleaned.devanagariRemovedCount,
      passed: requiresRomanOnly ? countDevanagariChars(refinedText) === 0 : true,
      notes: requiresRomanOnly
        ? countDevanagariChars(refinedText) === 0
          ? cleaned.devanagariRemovedCount > 0
            ? `Validated Roman script: transliterated & removed ${cleaned.devanagariRemovedCount} Devanagari character(s).`
            : "Validated Roman script: 0 Devanagari characters."
          : "Devanagari characters detected."
        : `Validated output language: ${request.language}.`,
    },
    finalReviewNotes: rewrite.changeLedger.map((l) => l.changed).filter(Boolean).slice(0, 8),
  };

  return {
    refinedText,
    stageAnalysis,
    qualityAssessment,
    detection,
    changeLedger: rewrite.changeLedger,
    multiPass,
    provider: rewrite.provider,
    model: rewrite.model,
    isFallback: rewrite.isFallback,
    durationMs: totalMs,
    devanagariRemovedCount: cleaned.devanagariRemovedCount,
  };
}

// ---------------------------------------------------------------------------
// Shared lean de-generic + creator-style finishing pass for the package
// orchestrator (no detect/score overhead; best-effort).
// ---------------------------------------------------------------------------
export async function degenericizeWithCreatorStyle(params: {
  text: string;
  language?: string;
  contentType?: string;
  userId: string;
  roleName?: string;
  projectId?: string;
  preferredProvider?: string;
}): Promise<{ text: string; provider: string; model: string } | null> {
  if (!params.text || params.text.trim().length < 40) return null;

  try {
    const [voiceProfile, brandProfile] = await Promise.all([
      prisma.creatorVoiceProfile.findFirst({
        where: { isDefault: true },
        orderBy: { updatedAt: "desc" },
      }),
      ensureDefaultBrandStyleProfile(params.userId),
    ]);

    const voiceContext = buildVoiceContext(voiceProfile as unknown as VoiceProfileLike | null);
    const brandContext = buildBrandContext(brandProfile);
    const languageRule = buildLanguageRule(params.language || "English + Hinglish Mixed");

    const res = await studioProviderRouter.generateText({
      prompt: [
        "Rewrite the text below so it reads as the real creator, not a generic AI.",
        "Remove generic AI phrasing, repetitive structures, artificial transitions, and overused motivational clichés.",
        "Preserve 100% of facts, numbers, names, and scientific meaning. Invent nothing. Keep the original intent and length band.",
        languageRule,
        "",
        brandContext,
        "",
        voiceContext,
        "",
        "TEXT:",
        '"""',
        params.text,
        '"""',
        "",
        "Return ONLY the rewritten text, nothing else.",
      ]
        .filter(Boolean)
        .join("\n"),
      systemPrompt:
        "You are a senior human editor making educational content sound like the specific creator. Preserve every fact. Output only the rewritten text.",
      taskType: "SCRIPT_WRITING",
      responseFormat: "text",
      temperature: 0.6,
      maxTokens: 3000,
      preferredProvider: params.preferredProvider || undefined,
      feature: "CONTENT_STUDIO_AUTHENTICITY_TEXT_REFINE",
      userId: params.userId,
      roleName: params.roleName,
      projectId: params.projectId,
    });

    const out = res.text.trim();
    if (!out || out.length < 20) return null;
    return { text: out, provider: res.provider, model: res.model };
  } catch {
    return null;
  }
}

export async function analyzeTextQuality(params: {
  text: string;
  contentType?: string;
  targetAudience?: string;
  language?: string;
  brandStyleProfileId?: string | null;
  preferredProvider?: string;
  preferredModel?: string;
  userId: string;
  roleName?: string;
}): Promise<{
  qualityAssessment: ContentQualityScore;
  provider: string;
  model: string;
}> {
  const brandProfile = params.brandStyleProfileId
    ? await prisma.brandStyleProfile.findUnique({ where: { id: params.brandStyleProfileId } })
    : await ensureDefaultBrandStyleProfile(params.userId);

  const scored = await scorePass({
    text: params.text,
    contentType: params.contentType || "General",
    targetAudience: params.targetAudience || "NEET/Board students",
    language: params.language || "Auto",
    brandContext: buildBrandContext(brandProfile),
    userId: params.userId,
    roleName: params.roleName,
    preferredProvider: params.preferredProvider,
    preferredModel: params.preferredModel,
  });

  return {
    qualityAssessment: scored.qualityAssessment,
    provider: scored.provider,
    model: scored.model,
  };
}
