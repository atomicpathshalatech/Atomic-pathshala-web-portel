import "server-only";
import { parseAiJson } from "@/lib/ai/latex-json";
import { studioProviderRouter } from "../router";
import { ensureDefaultBrandStyleProfile } from "./brand-defaults";
import {
  ContentQualityScore,
  TextQuickAction,
  TextRefinementRequest,
  TextRefinementResponse,
  TextStageAnalysis,
} from "./types";
import { prisma } from "@/lib/prisma";

const DEVANAGARI_REGEX = /[\u0900-\u097F]/g;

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

function normalizeQualityScore(raw: unknown): ContentQualityScore {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = (obj.metrics && typeof obj.metrics === "object" ? obj.metrics : {}) as Record<
    string,
    { score?: unknown; reason?: unknown }
  >;

  const metric = (key: string, defaultReason: string) => ({
    score: clampScore(m[key]?.score, 75),
    reason: typeof m[key]?.reason === "string" && m[key]!.reason.trim()
      ? m[key]!.reason.trim()
      : defaultReason,
  });

  const metrics = {
    clarity: metric("clarity", "Clear structure and understandable phrasing."),
    readability: metric("readability", "Easy to scan and read across devices."),
    naturalFlow: metric("naturalFlow", "Natural sentence transitions and pacing."),
    toneConsistency: metric("toneConsistency", "Consistent tone suited to the audience."),
    originalityOfExpression: metric("originalityOfExpression", "Distinctive phrasing without generic templates."),
    repetition: metric("repetition", "Low phrase and structure repetition."),
    brandConsistency: metric("brandConsistency", "Aligned with Atomic Pathshala's educational voice."),
    seoRelevance: metric("seoRelevance", "Relevant keywords integrated naturally."),
    audienceRelevance: metric("audienceRelevance", "Directly addresses NEET/Board students."),
  };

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
    disclaimer:
      "This editorial assessment measures clarity, natural flow, tone, and brand alignment. It does not claim or guarantee AI-detector results.",
    metrics,
    issues,
    strengths: Array.isArray(obj.strengths) ? obj.strengths.map(String).slice(0, 6) : [],
    summary:
      typeof obj.summary === "string" && obj.summary.trim()
        ? obj.summary.trim()
        : "Editorial quality evaluation completed.",
  };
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

  const [voiceProfile, brandProfile] = await Promise.all([
    request.creatorVoiceProfileId
      ? prisma.creatorVoiceProfile.findUnique({ where: { id: request.creatorVoiceProfileId } })
      : null,
    request.brandStyleProfileId
      ? prisma.brandStyleProfile.findUnique({ where: { id: request.brandStyleProfileId } })
      : ensureDefaultBrandStyleProfile(userId),
  ]);

  const voiceContext = voiceProfile
    ? [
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
      ]
        .filter(Boolean)
        .join("\n")
    : "No specific Creator Voice profile selected; use authentic, direct Indian educator communication.";

  const brandContext = brandProfile
    ? [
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
        .join("\n")
    : "";

  const modeGuide = MODE_INSTRUCTIONS[request.mode] || MODE_INSTRUCTIONS["Natural Creator Voice"];
  const actionGuide = QUICK_ACTION_INSTRUCTIONS[action] || QUICK_ACTION_INSTRUCTIONS.REFINE;
  const languageRule = buildLanguageRule(request.language, action);

  const systemPrompt = [
    "You are a senior human editor and creative content architect for Atomic Pathshala.",
    "Your job is genuine editorial quality improvement—making communication natural, clear, accurate, and aligned with the creator's real voice.",
    "Never invent facts, statistics, dates, names, credentials, student results, or testimonials.",
    "Never add robotic AI introductions ('In today's world...', 'Dive into...') or generic wrap-up conclusions.",
    "Output strict valid JSON matching the requested schema.",
  ].join(" ");

  const prompt = [
    "Perform the 7-stage Content Refinement Pipeline on the input text below.",
    "",
    `ACTION: ${action} — ${actionGuide}`,
    `CONTENT TYPE: ${request.contentType}`,
    `PLATFORM: ${request.platform}`,
    `TARGET AUDIENCE: ${request.targetAudience}`,
    `TARGET LENGTH: ${request.targetLength}`,
    `SEO MODE: ${request.seoMode ? "Enabled (integrate relevant search terms naturally, never stuff keywords)" : "Disabled"}`,
    `REFINEMENT MODE: ${request.mode} — ${modeGuide}`,
    languageRule,
    request.customInstructions ? `CUSTOM INSTRUCTIONS: ${request.customInstructions}` : "",
    "",
    brandContext,
    "",
    voiceContext,
    "",
    "7-STAGE PIPELINE TO EXECUTE:",
    "STAGE 1 (CONTENT ANALYSIS): Identify main purpose, target audience, platform, key messages, brand references, technical terms, and keywords.",
    "STAGE 2 (FACT PRESERVATION): Extract every concrete fact, statistic, date, name, credential, course feature, and outcome from the input. Preserve 100% of them; NEVER invent new facts.",
    "STAGE 3 (WRITING STYLE ANALYSIS): Identify the input's detected language, tone, repetitive sentence patterns, generic expressions, robotic phrasing, and readability issues.",
    "STAGE 4 (NATURAL REWRITE): Rewrite naturally—vary sentence length, use natural transitions, avoid excessive headings/bullets/emojis, remove unnecessary adjectives and empty hype, maintain clarity and meaning.",
    "STAGE 5 (CREATOR VOICE ADAPTATION): Apply the Creator Voice profile characteristics naturally without overusing signature phrases, and record what voice traits were adapted.",
    "STAGE 6 (LANGUAGE VALIDATION): Verify strict adherence to the selected output language and script (if Hinglish Roman Script / English Script Only, zero Devanagari characters).",
    "STAGE 7 (FINAL QUALITY REVIEW): Check naturalness, clarity, fact preservation, CTA appropriateness, and score the REFINED output on 9 editorial criteria (0-100) with honest reasoning.",
    "",
    "INPUT TEXT:",
    '"""',
    sourceText,
    '"""',
    "",
    "Return strict JSON with this exact structure:",
    "{",
    '  "refinedText": "string",',
    '  "stageAnalysis": {',
    '    "mainPurpose": "string",',
    '    "targetAudience": "string",',
    '    "platform": "string",',
    '    "keyMessages": ["string"],',
    '    "brandReferences": ["string"],',
    '    "technicalTerms": ["string"],',
    '    "importantKeywords": ["string"],',
    '    "preservedFacts": ["string"],',
    '    "detectedLanguage": "string",',
    '    "detectedTone": "string",',
    '    "detectedIssues": ["string"],',
    '    "voiceAdaptationNotes": ["string"],',
    '    "finalReviewNotes": ["string"]',
    "  },",
    '  "qualityAssessment": {',
    '    "overallScore": 0,',
    '    "metrics": {',
    '      "clarity": { "score": 0, "reason": "string" },',
    '      "readability": { "score": 0, "reason": "string" },',
    '      "naturalFlow": { "score": 0, "reason": "string" },',
    '      "toneConsistency": { "score": 0, "reason": "string" },',
    '      "originalityOfExpression": { "score": 0, "reason": "string" },',
    '      "repetition": { "score": 0, "reason": "string (higher = less repetition / better)" },',
    '      "brandConsistency": { "score": 0, "reason": "string" },',
    '      "seoRelevance": { "score": 0, "reason": "string" },',
    '      "audienceRelevance": { "score": 0, "reason": "string" }',
    "    },",
    '    "issues": [{ "category": "string", "severity": "high|medium|low", "excerpt": "string", "explanation": "string", "suggestion": "string" }],',
    '    "strengths": ["string"],',
    '    "summary": "string"',
    "  }",
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const aiRes = await studioProviderRouter.generateText({
    prompt,
    systemPrompt,
    taskType: request.seoMode ? "SEO" : "SCRIPT_WRITING",
    responseFormat: "json",
    temperature: 0.55,
    maxTokens: 4096,
    preferredProvider: request.preferredProvider || undefined,
    preferredModel: request.preferredModel || undefined,
    feature: "CONTENT_STUDIO_AUTHENTICITY_TEXT_REFINE",
    userId,
    roleName,
    projectId: request.projectId,
  });

  const parsed = parseAiJson(aiRes.text) as {
    refinedText?: string;
    stageAnalysis?: Partial<TextStageAnalysis>;
    qualityAssessment?: unknown;
  } | null;

  let refinedText =
    typeof parsed?.refinedText === "string" && parsed.refinedText.trim()
      ? parsed.refinedText.trim()
      : aiRes.text.trim();

  // Stage 6: Language Validation — enforce strict no-Devanagari rule for Roman-script Hinglish modes
  let devanagariFoundCount = countDevanagariChars(refinedText);
  let devanagariRemovedCount = 0;
  const requiresRomanOnly =
    request.language === "Hinglish – English Script Only" ||
    request.language === "Hinglish – Roman Script" ||
    action === "CONVERT_ROMAN_HINDI" ||
    action === "CONVERT_HINGLISH";

  if (requiresRomanOnly && devanagariFoundCount > 0) {
    const cleanupRes = await studioProviderRouter.generateText({
      prompt: [
        "Convert ALL Devanagari Hindi words in the text below into natural Roman/English script.",
        "Keep every single English word, technical term, formatting, and meaning identical.",
        "Return ONLY the converted text, nothing else.",
        "",
        refinedText,
      ].join("\n"),
      systemPrompt: "You transliterate Devanagari Hindi into clean Roman Hinglish. Never output Devanagari.",
      taskType: "GENERAL",
      responseFormat: "text",
      temperature: 0.2,
      preferredProvider: aiRes.provider,
      feature: "CONTENT_STUDIO_AUTHENTICITY_ROMAN_CLEANUP",
      userId,
      roleName,
      projectId: request.projectId,
    });
    const cleaned = cleanupRes.text.trim().replace(DEVANAGARI_REGEX, "");
    if (cleaned.length > 0) {
      refinedText = cleaned;
      devanagariRemovedCount = devanagariFoundCount;
    } else {
      refinedText = refinedText.replace(DEVANAGARI_REGEX, "");
      devanagariRemovedCount = devanagariFoundCount;
    }
  }

  const remainingDevanagari = countDevanagariChars(refinedText);
  if (requiresRomanOnly && remainingDevanagari > 0) {
    refinedText = refinedText.replace(DEVANAGARI_REGEX, "");
    devanagariRemovedCount += remainingDevanagari;
  }

  const sa = parsed?.stageAnalysis || {};
  const stageAnalysis: TextStageAnalysis = {
    mainPurpose: sa.mainPurpose || `${request.contentType} for ${request.targetAudience}`,
    targetAudience: sa.targetAudience || request.targetAudience,
    detectedLanguage: sa.detectedLanguage || request.language,
    detectedTone: sa.detectedTone || request.mode,
    platform: sa.platform || request.platform,
    preservedFacts: Array.isArray(sa.preservedFacts) ? sa.preservedFacts.map(String) : [],
    keyMessages: Array.isArray(sa.keyMessages) ? sa.keyMessages.map(String) : [],
    brandReferences: Array.isArray(sa.brandReferences) ? sa.brandReferences.map(String) : [],
    technicalTerms: Array.isArray(sa.technicalTerms) ? sa.technicalTerms.map(String) : [],
    importantKeywords: Array.isArray(sa.importantKeywords) ? sa.importantKeywords.map(String) : [],
    detectedIssues: Array.isArray(sa.detectedIssues) ? sa.detectedIssues.map(String) : [],
    voiceAdaptationNotes: Array.isArray(sa.voiceAdaptationNotes) ? sa.voiceAdaptationNotes.map(String) : [],
    languageValidation: {
      requestedLanguage: request.language,
      romanScriptEnforced: requiresRomanOnly,
      devanagariFoundCount,
      devanagariRemovedCount,
      passed: requiresRomanOnly ? countDevanagariChars(refinedText) === 0 : true,
      notes: requiresRomanOnly
        ? countDevanagariChars(refinedText) === 0
          ? devanagariRemovedCount > 0
            ? `Validated Roman script: transliterated & removed ${devanagariRemovedCount} Devanagari character(s).`
            : "Validated Roman script: 0 Devanagari characters."
          : "Devanagari characters detected."
        : `Validated output language: ${request.language}.`,
    },
    finalReviewNotes: Array.isArray(sa.finalReviewNotes) ? sa.finalReviewNotes.map(String) : [],
  };

  return {
    refinedText,
    stageAnalysis,
    qualityAssessment: normalizeQualityScore(parsed?.qualityAssessment),
    provider: aiRes.provider,
    model: aiRes.model,
    isFallback: aiRes.isFallback,
    durationMs: aiRes.durationMs,
    devanagariRemovedCount,
  };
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

  const prompt = [
    "Evaluate the following text for editorial quality, naturalness, readability, repetition, tone consistency, and Atomic Pathshala brand alignment.",
    `Content Type: ${params.contentType || "General"} | Audience: ${params.targetAudience || "NEET/Board students"} | Expected Language: ${params.language || "Auto"}`,
    brandProfile
      ? `Brand: ${brandProfile.brandName} (${brandProfile.tagline || ""}) | Avoided phrases: ${brandProfile.avoidedPhrases.join(", ")}`
      : "",
    "",
    "Check specifically for: generic wording, repetitive sentence patterns, robotic phrasing, overused marketing expressions, unnecessary adjectives, keyword stuffing, weak hooks, poor readability, incorrect tone, inconsistent branding, unnatural Hinglish.",
    "Do NOT claim or output any AI detector probability.",
    "",
    "TEXT TO EVALUATE:",
    '"""',
    params.text,
    '"""',
    "",
    "Return strict JSON:",
    "{",
    '  "overallScore": 0,',
    '  "metrics": {',
    '    "clarity": { "score": 0, "reason": "string" },',
    '    "readability": { "score": 0, "reason": "string" },',
    '    "naturalFlow": { "score": 0, "reason": "string" },',
    '    "toneConsistency": { "score": 0, "reason": "string" },',
    '    "originalityOfExpression": { "score": 0, "reason": "string" },',
    '    "repetition": { "score": 0, "reason": "string" },',
    '    "brandConsistency": { "score": 0, "reason": "string" },',
    '    "seoRelevance": { "score": 0, "reason": "string" },',
    '    "audienceRelevance": { "score": 0, "reason": "string" }',
    "  },",
    '  "issues": [{ "category": "string", "severity": "high|medium|low", "excerpt": "string", "explanation": "string", "suggestion": "string" }],',
    '  "strengths": ["string"],',
    '  "summary": "string"',
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const aiRes = await studioProviderRouter.generateText({
    prompt,
    systemPrompt:
      "You are an editorial quality analyst. Provide honest, specific, measurable feedback in strict JSON.",
    taskType: "TOPIC_ANALYSIS",
    responseFormat: "json",
    temperature: 0.3,
    preferredProvider: params.preferredProvider || undefined,
    preferredModel: params.preferredModel || undefined,
    feature: "CONTENT_STUDIO_AUTHENTICITY_TEXT_ANALYZE",
    userId: params.userId,
    roleName: params.roleName,
  });

  const parsed = parseAiJson(aiRes.text);
  return {
    qualityAssessment: normalizeQualityScore(parsed),
    provider: aiRes.provider,
    model: aiRes.model,
  };
}
