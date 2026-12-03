export interface VerifiedProductFeature {
  id: string;
  title: string;
  category: string;
  route: string;
  description: string;
  highlights: string[];
  studentBenefit: string;
  cta: string;
  verifiedInCodebase: boolean;
}

export interface VerifiedAiFeature {
  id: string;
  name: string;
  status: "LIVE" | "BETA" | "UNDER_DEVELOPMENT" | "PLANNED";
  whatItDoes: string;
  actualWorkflow: string;
  studentBenefit: string;
  verifiedModule: string;
}

export const VERIFIED_PRODUCT_FEATURES: VerifiedProductFeature[] = [
  {
    id: "live-classes",
    title: "Live Interactive Classes",
    category: "Teaching & Classroom",
    route: "/team/live-class",
    description: "Real-time LiveKit & YouTube-backed live classes with attendance tracking, live polls, and hand-raise.",
    highlights: ["LiveKit low-latency streaming", "Real-time quizzes & polls", "Verified attendance tracking"],
    studentBenefit: "Attend interactive classes from anywhere with instant doubt resolution.",
    cta: "Join Live Classes on Atomic Pathshala",
    verifiedInCodebase: true,
  },
  {
    id: "recorded-classes",
    title: "Recorded Lecture Library",
    category: "Self-Paced Learning",
    route: "/team/recorded-lectures",
    description: "Chapter-mapped recorded lectures with playback progress tracking and downloadable lecture notes.",
    highlights: ["Chapter-wise structured library", "Playback resume & watch tracking", "Lecture summaries & notes"],
    studentBenefit: "Revise any concept at your own pace with structured chapter playlists.",
    cta: "Explore Recorded Lectures",
    verifiedInCodebase: true,
  },
  {
    id: "online-test-portal",
    title: "Online Test Portal (NTA Pattern)",
    category: "Assessment",
    route: "/team/tests",
    description: "Full-length mock tests, test series, and chapter tests with section timing and negative marking.",
    highlights: ["NEET & JEE marking schemes", "Section-wise navigation", "Integrity & violation monitoring"],
    studentBenefit: "Experience real exam conditions before the actual exam day.",
    cta: "Take a Mock Test Today",
    verifiedInCodebase: true,
  },
  {
    id: "instant-test-analysis",
    title: "Instant Test & Rank Analysis",
    category: "Analytics",
    route: "/api/tests",
    description: "Immediate post-test breakdown covering subject stats, chapter accuracy, error taxonomy, and NEET rank estimation.",
    highlights: ["Subject & chapter accuracy", "Error breakdown & NCERT plan", "NEET equivalent rank estimate"],
    studentBenefit: "Know exactly where marks were lost within seconds of submitting.",
    cta: "See Your Detailed Test Analysis",
    verifiedInCodebase: true,
  },
  {
    id: "question-practice-zone",
    title: "Question Practice & NCERT Hub",
    category: "Practice",
    route: "/team/ncert",
    description: "Line-by-line NCERT practice and targeted quiz sessions across Physics, Chemistry, and Biology.",
    highlights: ["NCERT line-by-line mapping", "Topic & difficulty filters", "Instant solution review"],
    studentBenefit: "Master high-yield NCERT concepts with focused daily practice.",
    cta: "Practice NCERT Questions",
    verifiedInCodebase: true,
  },
  {
    id: "question-bank",
    title: "Verified Bilingual Question Bank",
    category: "Content Infrastructure",
    route: "/team/questions",
    description: "Multi-stage QC-verified question repository with PYQs, diagrams, and Hindi/English translations.",
    highlights: ["2-stage human + AI QC", "PYQ exam & year tagging", "Bilingual EN + HI support"],
    studentBenefit: "Practice error-free, exam-accurate questions in your preferred language.",
    cta: "Explore Atomic Question Bank",
    verifiedInCodebase: true,
  },
  {
    id: "dpp",
    title: "Daily Practice Problems (DPP)",
    category: "Daily Consistency",
    route: "/team/dpp",
    description: "Structured DPPs linked directly to chapters with automated scoring and PDF export.",
    highlights: ["Chapter-linked daily sheets", "Timed practice & instant key", "Printable branded PDFs"],
    studentBenefit: "Build daily problem-solving momentum alongside every lecture.",
    cta: "Solve Today's DPP",
    verifiedInCodebase: true,
  },
  {
    id: "bilingual-learning",
    title: "Bilingual Learning (Hindi & English)",
    category: "Accessibility",
    route: "/team/questions/bilingual",
    description: "Full support for English and Hindi medium questions, study materials, and test modes.",
    highlights: ["Dual-language question toggle", "Hindi & English study notes", "Bilingual test mode"],
    studentBenefit: "Learn and test in the language you understand best.",
    cta: "Switch Medium Anytime",
    verifiedInCodebase: true,
  },
  {
    id: "doubt-support",
    title: "Doubt Desk & 1-on-1 Booking",
    category: "Mentorship",
    route: "/team/doubts",
    description: "Dedicated doubt ticket resolution with image attachments, voice/video explanations, and 1-on-1 slot booking.",
    highlights: ["Photo & voice doubt replies", "1-on-1 faculty doubt slots", "Subject-tagged tracking"],
    studentBenefit: "Never stay stuck on a concept — get verified faculty explanations.",
    cta: "Ask Your Doubt Now",
    verifiedInCodebase: true,
  },
  {
    id: "interactive-whiteboard",
    title: "Interactive Teaching Whiteboard",
    category: "Classroom Tech",
    route: "/team/whiteboard",
    description: "Multi-page digital whiteboard with ink rendering, question overlays, live polls, and PDF/PPTX export.",
    highlights: ["Crisp vector ink & diagrams", "In-class quiz overlays", "One-click class notes PDF"],
    studentBenefit: "Download clean, structured board notes right after class.",
    cta: "Experience Smart Classes",
    verifiedInCodebase: true,
  },
  {
    id: "study-material",
    title: "Downloadable Notes & Modules",
    category: "Resources",
    route: "/team/study-material",
    description: "Formula sheets, mind maps, and chapter modules crafted in Module Studio.",
    highlights: ["Formula sheets & mind maps", "Chapter-wise PDF modules", "English & Hindi editions"],
    studentBenefit: "Revise entire chapters quickly with curated, exam-ready notes.",
    cta: "Download Study Material",
    verifiedInCodebase: true,
  },
];

export const VERIFIED_AI_FEATURES: VerifiedAiFeature[] = [
  {
    id: "ai-doubt-solver",
    name: "Atomic Guru & AI Doubt Solver",
    status: "LIVE",
    whatItDoes: "Provides step-by-step explanations for student doubts and concept queries using verified academic context.",
    actualWorkflow: "Student submits a question in Atomic Guru or Doubt Desk -> Server routes to configured AI provider -> Returns structured LaTeX/step-by-step explanation.",
    studentBenefit: "24/7 instant conceptual clarity between live classes.",
    verifiedModule: "src/app/api/atomic-guru & src/app/api/doubts/ai-solve",
  },
  {
    id: "ai-question-extraction",
    name: "AI-Assisted PDF & OCR Question Extraction",
    status: "LIVE",
    whatItDoes: "Extracts questions, options, formulas, and diagrams from uploaded PDFs into structured database drafts.",
    actualWorkflow: "Admin uploads PDF -> ExtractionJob + OCR pipeline segments questions -> Human QC reviews and approves into Question Bank.",
    studentBenefit: "Faster availability of verified PYQs and practice sets.",
    verifiedModule: "src/app/(team)/team/question-extract",
  },
  {
    id: "ai-question-qc",
    name: "Multi-AI Question Quality Control (QC)",
    status: "LIVE",
    whatItDoes: "Audits questions for answer-key accuracy, ambiguity, diagram alignment, and NCERT mapping before publishing.",
    actualWorkflow: "Question enters QC -> MultiAiQcEngine runs structured audit -> Flags issues for human SME review.",
    studentBenefit: "High accuracy and minimal erroneous questions in mock tests.",
    verifiedModule: "src/lib/question-qc & src/components/team/MultiAiQcEngine.tsx",
  },
  {
    id: "smart-test-analysis",
    name: "Smart Test Analysis & NEET Rank Predictor",
    status: "LIVE",
    whatItDoes: "Generates chapter-level diagnostics, error taxonomy, and NEET AIR bracket estimates from real attempt data.",
    actualWorkflow: "Attempt submitted -> analysis-engine.ts computes subject/chapter/error stats -> Stores TestAttemptAnalysis.",
    studentBenefit: "Actionable post-test roadmap instead of just a raw score.",
    verifiedModule: "src/lib/test-engine/analysis-engine.ts",
  },
  {
    id: "ai-study-plan",
    name: "Personalized Study Plan & Coach",
    status: "BETA",
    whatItDoes: "Creates daily study tasks and revision schedules tailored to student weak chapters and exam date.",
    actualWorkflow: "Student sets target -> StudyPlan API generates tasks -> Tracks completion alongside test performance.",
    studentBenefit: "Structured daily study routine without guesswork.",
    verifiedModule: "src/app/api/atomic-guru/study-plan",
  },
  {
    id: "ai-translation",
    name: "AI Bilingual Translation Pipeline",
    status: "LIVE",
    whatItDoes: "Assists faculty in translating English questions into Hindi (Devanagari) for bilingual tests.",
    actualWorkflow: "Source question -> AI translation draft -> Bilingual SME verification -> Stored in QuestionTranslation.",
    studentBenefit: "Equal quality practice material for Hindi-medium aspirants.",
    verifiedModule: "src/app/(team)/team/questions/bilingual",
  },
];
