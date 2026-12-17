import type {
  ChangeLedgerEntry,
  ContentQualityScore,
  CreatorVoiceSample,
  DetectionEntry,
  ImageAnalysisReport,
  ImageMetadataInspection,
  TextStageAnalysis,
  ThumbnailQualityReport,
} from "@/lib/ai-studio/authenticity/types";

export interface CreatorVoiceProfileRow {
  id: string;
  name: string;
  description: string | null;
  preferredLanguage: string;
  hindiEnglishRatio: string;
  romanHindiPreference: boolean;
  sentenceLength: string;
  formality: string;
  conversationalLevel: string;
  humor: string;
  teachingTone: string;
  marketingTone: string;
  preferredVocabulary: string[];
  avoidedVocabulary: string[];
  ctaStyle: string | null;
  emojiUsage: string;
  formattingPreference: string;
  commonExpressions: string[];
  writingRhythm: string | null;
  sampleTexts: CreatorVoiceSample[] | null;
  isDefault: boolean;
  updatedAt: string;
}

export interface BrandStyleProfileRow {
  id: string;
  brandName: string;
  tagline: string | null;
  audience: string[];
  subjects: string[];
  subjectColors: Record<string, string> | null;
  visualPreferences: Record<string, unknown> | null;
  toneRules: string[];
  avoidedPhrases: string[];
  preferredTerms: string[];
  ctaTemplates: string[];
  isDefault: boolean;
}

export interface RefinementVersionRow {
  id: string;
  projectId: string;
  versionNumber: number;
  label: string;
  stage: string;
  originalInput: string | null;
  refinedOutput: string | null;
  userEditedOutput: string | null;
  originalImageUrl: string | null;
  refinedImageUrl: string | null;
  variationUrls: Array<{ id?: string; url: string; label: string; provider?: string; model?: string }> | null;
  provider: string | null;
  model: string | null;
  settingsJson: Record<string, unknown> | null;
  analysisResultJson: {
    stageAnalysis?: TextStageAnalysis;
    qualityAssessment?: ContentQualityScore;
  } | null;
  detectionJson: DetectionEntry[] | null;
  changeLedgerJson: ChangeLedgerEntry[] | null;
  imageAnalysisJson: {
    analysis?: ImageAnalysisReport;
    metadata?: ImageMetadataInspection;
  } | null;
  qualityReportJson: ThumbnailQualityReport | null;
  createdAt: string;
}

export interface RefinementProjectRow {
  id: string;
  title: string;
  projectKind: "TEXT" | "THUMBNAIL" | "IMAGE" | string;
  contentType: string;
  platform: string;
  language: string;
  tone: string;
  targetAudience: string;
  seoMode: boolean;
  targetLength: string;
  customInstructions: string | null;
  creatorVoiceProfileId: string | null;
  brandStyleProfileId: string | null;
  currentVersionNumber: number;
  updatedAt: string;
  versions: RefinementVersionRow[];
}

export interface ImportableScriptRow {
  id: string;
  title: string;
  bodyMarkdown: string;
  language: string;
  style: string | null;
  project?: { id: string; title: string } | null;
}

export interface ImportableAssetRow {
  id: string;
  title: string | null;
  publicUrl: string | null;
  assetType: string;
  project?: { id: string; title: string } | null;
}

export interface ProviderOption {
  provider: string;
  modelId: string;
  displayName: string;
  isDefault: boolean;
}
