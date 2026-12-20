import {
  GenerationLanguage,
  NeetDifficulty,
  QuestionValidationReport,
  RawAiGeneratedQuestion,
} from "./types";

export interface AIProvider {
  name: string;

  detectTopicsFromPdf(params: {
    pdfText: string;
    subject: string;
    chapter: string;
  }): Promise<
    Array<{
      topic: string;
      topicHindi?: string;
      subtopics: string[];
      pageEstimate: number[];
      conceptSummary: string;
      hasDiagramReferences: boolean;
    }>
  >;

  generateQuestions(params: {
    method: "AI" | "PDF";
    subject: string;
    chapter: string;
    selectedTopics: string[];
    selectedSubtopics?: string[];
    difficultyMix: Record<NeetDifficulty, number>;
    questionTypeCounts: Record<string, number>;
    language: GenerationLanguage;
    sourceMode?: "NCERT_ONLY" | "NCERT_PYQ" | "NCERT_VERIFIED" | "OPEN_ACADEMIC";
    cognitiveLevel?: string;
    primaryNature?: string;
    sourceText?: string;
    sourceImageDescriptions?: Array<{ id: string; page: number; description: string }>;
    imageMode?: "NCERT_FIGURE_ONLY" | "NCERT_GENERATED" | "GENERATED_DIAGRAM" | "USER_UPLOADED" | "NONE";
    figurePreference?: "AUTO" | "MANUAL";
    customInstruction?: string;
    /** Stop starting new chunks after this time (epoch ms) and return what was made. */
    deadlineMs?: number;
  }): Promise<RawAiGeneratedQuestion[]>;

  validateQuestion(question: {
    statementEn: string;
    statementHi?: string;
    optionsEn: Record<string, string>;
    optionsHi?: Record<string, string>;
    correctAnswer: string[];
    solutionEn?: string;
    subject: string;
    chapter: string;
    questionType: string;
    topic?: string;
    allowedTopics?: string[];
    figureDescription?: string;
  }): Promise<QuestionValidationReport>;
}
