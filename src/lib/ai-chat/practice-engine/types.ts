import type { QuestionType, QuizQuestion } from "@/lib/ai-chat/quiz";

export type DifficultyTier = 1 | 2 | 3 | 4;

export interface BilingualText {
  en: string;
  hi: string;
}

export interface BilingualStatement {
  label?: string;
  en: string;
  hi: string;
}

export interface BilingualMatchItem {
  label?: string;
  en: string;
  hi: string;
}

export interface DifficultyProfile {
  tier: DifficultyTier;
  conceptualDepth: number; // 1-5
  reasoningSteps: number; // 1-5
  timeIntensity: number; // 1-5
  factualPrecision: number; // 1-5
  expectedTimeSec: number;
}

export interface DistractorReason {
  optionIndex: number;
  label: string;
  reasonEn: string;
  reasonHi?: string;
}

export interface RichBilingualQuestion extends QuizQuestion {
  canonicalId?: string;
  textEn?: string;
  textHi?: string;
  optionsEn?: string[];
  optionsHi?: string[];
  statementsBilingual?: BilingualStatement[];
  assertionEn?: string;
  assertionHi?: string;
  reasonEn?: string;
  reasonHi?: string;
  passageEn?: string;
  passageHi?: string;
  columnIBilingual?: BilingualMatchItem[];
  columnIIBilingual?: BilingualMatchItem[];
  explainQuestionEn?: string;
  explainQuestionHi?: string;
  conceptEn?: string;
  conceptHi?: string;
  solutionEn?: string;
  solutionHi?: string;
  explanationHi?: string;
  distractorAnalysis?: DistractorReason[];
  ncertReference?: string;
  pyqConceptRef?: string;
  cognitiveSkill?: string;
  expectedTimeSec?: number;
  difficultyTier?: DifficultyTier;
  difficultyProfile?: DifficultyProfile;
  imageUrl?: string;
  imageAlt?: string;
  imageSource?: string;
  semanticFingerprint?: string;
}

export interface TopicContext {
  subject: string;
  chapter?: string;
  topic?: string;
  ncertExcerpts: Array<{
    documentName: string;
    pageNumber: number;
    excerpt: string;
    language?: string;
  }>;
  hindiNcertTerms?: string[];
  pyqReferences: Array<{
    exam: string;
    year: number;
    chapter: string;
    topic: string;
  }>;
  hasVerifiedPyq: boolean;
  matchedTopicNames: string[];
}

export interface ValidationOutcome {
  valid: boolean;
  reasons: string[];
  incomplete: boolean;
  bilingualComplete: boolean;
  difficultyProfile: DifficultyProfile;
  question: RichBilingualQuestion;
}

export interface ProgressionState {
  topicKey: string;
  attemptsCount: number;
  currentTier: DifficultyTier;
  accuracyPercent: number | null;
  avgTimeSec: number;
  seenQuestionIds: string[];
  seenConcepts: string[];
}
