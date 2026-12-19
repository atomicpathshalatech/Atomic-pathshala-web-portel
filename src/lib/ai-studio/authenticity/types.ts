export const OUTPUT_LANGUAGES = [
  "English",
  "Hindi",
  "Hinglish – Roman Script",
  "Hinglish – English Script Only",
  "Hindi – Devanagari",
  "English + Hinglish Mixed",
] as const;

export type OutputLanguage = (typeof OUTPUT_LANGUAGES)[number];

export const TEXT_REFINEMENT_MODES = [
  "Natural Creator Voice",
  "Professional Human Editing",
  "Teacher/Faculty Style",
  "Student-Friendly Communication",
  "Conversational Hinglish",
  "SEO-Friendly YouTube Content",
  "Marketing Copy",
  "Social Media Caption",
  "WhatsApp Announcement",
  "Motivational Speech",
  "Educational Explanation",
  "Minimal & Direct",
  "Personal Storytelling",
  "Custom Style",
] as const;

export type TextRefinementMode = (typeof TEXT_REFINEMENT_MODES)[number];

export const TEXT_CONTENT_TYPES = [
  "YouTube Title",
  "YouTube Description",
  "Tags & Hashtags",
  "Social Media Caption",
  "WhatsApp Message",
  "Student Announcement",
  "Teacher Speech",
  "Promotional Campaign",
  "Website Content",
  "Email Content",
  "Script & Voiceover",
  "Educational Explanation",
  "General Writing",
] as const;

export type TextContentType = (typeof TEXT_CONTENT_TYPES)[number];

export const TEXT_PLATFORMS = [
  "YouTube",
  "Instagram",
  "WhatsApp",
  "Telegram",
  "Website",
  "Email",
  "Classroom / App",
  "General",
] as const;

export const TEXT_LENGTH_OPTIONS = ["Short", "Medium", "Detailed", "Preserve Original"] as const;

export type TextQuickAction =
  | "REFINE"
  | "HUMANIZE"
  | "IMPROVE"
  | "REFINE_AGAIN"
  | "SHORTEN"
  | "EXPAND"
  | "MAKE_CONVERSATIONAL"
  | "MAKE_PROFESSIONAL"
  | "IMPROVE_HOOK"
  | "IMPROVE_CTA"
  | "SIMPLIFY"
  | "CHANGE_TONE"
  | "CONVERT_HINGLISH"
  | "CONVERT_ENGLISH"
  | "CONVERT_ROMAN_HINDI"
  | "REMOVE_UNNECESSARY_WORDS"
  | "FIX_GRAMMAR"
  | "PRESERVE_MEANING";

// The nine quality axes required by the Atomic Authenticity & Content Quality
// Engine spec (§3). `accuracy` and `sourceReliability` FLAG unsupported or
// unverifiable claims — they are NOT a fact-check, and NONE of these is an
// AI-detection measure (see `disclaimer`).
export interface QualityMetric {
  score: number;
  reason: string;
}

export const QUALITY_METRIC_KEYS = [
  "originality",
  "clarity",
  "accuracy",
  "usefulness",
  "readability",
  "audienceRelevance",
  "repetition",
  "brandConsistency",
  "sourceReliability",
] as const;

export type QualityMetricKey = (typeof QUALITY_METRIC_KEYS)[number];

export const QUALITY_METRIC_LABELS: Record<QualityMetricKey, string> = {
  originality: "Originality",
  clarity: "Clarity",
  accuracy: "Accuracy",
  usefulness: "Usefulness",
  readability: "Readability",
  audienceRelevance: "Audience Relevance",
  repetition: "Repetition (higher = less repetitive)",
  brandConsistency: "Brand Consistency",
  sourceReliability: "Source Reliability",
};

export interface ContentQualityScore {
  overallScore: number;
  label: "Content Quality Assessment";
  disclaimer: string;
  metrics: Record<QualityMetricKey, QualityMetric>;
  issues: Array<{
    category: string;
    severity: "high" | "medium" | "low";
    excerpt?: string;
    explanation: string;
    suggestion: string;
  }>;
  strengths: string[];
  summary: string;
}

// Pass A — a generic/repetitive/cliché span detected in the INPUT text.
export interface DetectionEntry {
  type: string; // e.g. "Generic AI expression", "Repetitive structure", "Unsupported claim"
  excerpt: string;
  why: string;
}

// Pass B — one line of the "what was checked / found / changed" ledger (§6).
export interface ChangeLedgerEntry {
  check: string; // what was checked
  found: string; // what was found
  changed: string; // what was changed (or "No change needed")
}

export interface TextStageAnalysis {
  // Stage 1: Content Analysis
  mainPurpose: string;
  targetAudience: string;
  platform: string;
  keyMessages: string[];
  brandReferences: string[];
  technicalTerms: string[];
  importantKeywords: string[];
  // Stage 2: Fact Preservation
  preservedFacts: string[];
  // Stage 3: Writing Style Analysis
  detectedLanguage: string;
  detectedTone: string;
  detectedIssues: string[];
  // Stage 5: Creator Voice Adaptation
  voiceAdaptationNotes: string[];
  // Stage 6: Language Validation
  languageValidation: {
    requestedLanguage: string;
    romanScriptEnforced: boolean;
    devanagariFoundCount: number;
    devanagariRemovedCount: number;
    passed: boolean;
    notes: string;
  };
  // Stage 7: Final Quality Review
  finalReviewNotes: string[];
}

export interface TextRefinementRequest {
  inputText: string;
  action?: TextQuickAction;
  contentType: string;
  language: OutputLanguage | string;
  mode: TextRefinementMode | string;
  targetAudience: string;
  platform: string;
  seoMode: boolean;
  targetLength: string;
  customInstructions?: string;
  creatorVoiceProfileId?: string | null;
  brandStyleProfileId?: string | null;
  preferredProvider?: string;
  preferredModel?: string;
  projectId?: string;
  previousRefinedText?: string;
}

export interface TextRefinementResponse {
  refinedText: string;
  stageAnalysis: TextStageAnalysis;
  qualityAssessment: ContentQualityScore;
  detection: DetectionEntry[];
  changeLedger: ChangeLedgerEntry[];
  multiPass: boolean;
  provider: string;
  model: string;
  isFallback: boolean;
  durationMs: number;
  devanagariRemovedCount: number;
}

// ============================================================================
// THUMBNAIL & IMAGE REFINEMENT TYPES
// ============================================================================

export const IMAGE_REFINEMENT_ACTIONS = [
  { id: "IMPROVE_COMPOSITION", label: "Improve Composition" },
  { id: "IMPROVE_VISUAL_HIERARCHY", label: "Improve Visual Hierarchy" },
  { id: "IMPROVE_TYPOGRAPHY", label: "Improve Typography" },
  { id: "IMPROVE_CONTRAST", label: "Improve Contrast" },
  { id: "IMPROVE_LIGHTING", label: "Improve Lighting" },
  { id: "IMPROVE_COLOR_GRADING", label: "Improve Color Grading" },
  { id: "IMPROVE_SUBJECT_PLACEMENT", label: "Improve Subject Placement" },
  { id: "IMPROVE_BACKGROUND", label: "Improve Background" },
  { id: "REPLACE_BACKGROUND", label: "Replace Background" },
  { id: "REMOVE_BACKGROUND", label: "Remove / Isolate Subject (Cutout)" },
  { id: "IMPROVE_READABILITY", label: "Improve Thumbnail Readability" },
  { id: "IMPROVE_MOBILE_VISIBILITY", label: "Improve Mobile Visibility" },
  { id: "REDUCE_CLUTTER", label: "Reduce Visual Clutter" },
  { id: "IMPROVE_BRAND_CONSISTENCY", label: "Improve Brand Consistency" },
  { id: "ADD_BRAND_ELEMENTS", label: "Add Original Brand Elements" },
  { id: "REPLACE_GENERIC_ELEMENTS", label: "Replace Generic Visual Elements" },
  { id: "CREATE_VARIATIONS", label: "Create Multiple Creative Variations" },
] as const;

export type ImageRefinementActionId = (typeof IMAGE_REFINEMENT_ACTIONS)[number]["id"];

export interface ImageAnalysisReport {
  mainSubject: string;
  backgroundDescription: string;
  detectedText: string[];
  colorPalette: string[];
  layoutSummary: string;
  subjectPlacement: string;
  lightingAssessment: string;
  contrastAssessment: string;
  typographyAssessment: string;
  visualHierarchyAssessment: string;
  negativeSpaceAssessment: string;
  brandingAssessment: string;
  compositionProblems: string[];
  mobileReadabilityNotes: string;
  unnecessaryDecorativeElements: string[];
  genericVisualElements: string[];
  designInconsistencies: string[];
  misleadingVisualClaims: string[];
}

export interface ThumbnailQualityReport {
  overallScore: number;
  disclaimer: string;
  scores: {
    originality: { score: number; reason: string };
    mobileReadability: { score: number; reason: string };
    visualHierarchy: { score: number; reason: string };
    contrast: { score: number; reason: string };
    topicClarity: { score: number; reason: string };
    composition: { score: number; reason: string };
    brandConsistency: { score: number; reason: string };
    creativeQuality: { score: number; reason: string };
  };
  actionableSuggestions: string[];
  excessiveTextWarning: boolean;
  clutterWarning: boolean;
  repetitiveTemplateWarning: boolean;
  misleadingClaimWarning: boolean;
}

export interface ImageMetadataInspection {
  format: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  aspectRatio: string | null;
  hasExif: boolean;
  hasXmpOrPngText: boolean;
  softwareOrCreatorTags: string[];
  provenanceNote: string;
}

export interface ImageAnalysisFullResult {
  analysis: ImageAnalysisReport;
  thumbnailQualityReport: ThumbnailQualityReport;
  metadata: ImageMetadataInspection;
  provider: string;
  model: string;
}

export interface CreatorVoiceSample {
  title: string;
  category: string;
  content: string;
  addedAt: string;
}
