import type { CanvasElement, GraphicFormatId, TemplateCategory } from "./types";

export interface BuiltInTemplatePreset {
  id: string;
  name: string;
  category: TemplateCategory;
  description: string;
  defaultFormat: GraphicFormatId;
  supportedFormats: GraphicFormatId[];
  colorTheme: {
    primary: string;
    secondary: string;
    accent: string;
    background: string;
    text: string;
  };
  elements: CanvasElement[];
}

export const BUILT_IN_TEMPLATES: BuiltInTemplatePreset[] = [
  {
    id: "tpl-test-performance",
    name: "Test Performance Report",
    category: "TEST_PERFORMANCE",
    description: "Highlight test participation, average score, highest score, and subject accuracy.",
    defaultFormat: "LINKEDIN_PORTRAIT",
    supportedFormats: ["LINKEDIN_PORTRAIT", "IG_PORTRAIT", "IG_SQUARE", "PDF_A4"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "TEST PERFORMANCE REPORT", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 145, width: 936, height: 110, text: "NEET Grand Mock Test — Performance Insights", color: "#0F172A", fontSize: 46, fontWeight: "900", textAlign: "left" },
      { id: "sub-1", type: "text", x: 72, y: 265, width: 936, height: 50, text: "Real-time assessment analytics from Atomic Pathshala Test Portal", color: "#475569", fontSize: 24, fontWeight: "500", textAlign: "left" },
      { id: "m-1", type: "metric_card", x: 72, y: 350, width: 450, height: 190, label: "Students Appeared", value: "0", subValue: "Verified attempts", backgroundColor: "#0F172A", color: "#FFFFFF", borderRadius: 24, dataKey: "test.appeared" },
      { id: "m-2", type: "metric_card", x: 558, y: 350, width: 450, height: 190, label: "Average Accuracy", value: "0%", subValue: "Across all subjects", backgroundColor: "#0B5ED7", color: "#FFFFFF", borderRadius: 24, dataKey: "test.avgAccuracy" },
      { id: "chart-1", type: "chart_bar", x: 72, y: 580, width: 936, height: 460, label: "Subject-wise Accuracy (%)", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 24, items: [{ label: "Physics", value: "68", color: "#0B5ED7" }, { label: "Chemistry", value: "74", color: "#38BDF8" }, { label: "Biology", value: "82", color: "#16A34A" }] },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-subject-performance",
    name: "Subject Performance",
    category: "SUBJECT_PERFORMANCE",
    description: "Subject-level accuracy and chapter mastery breakdown.",
    defaultFormat: "LINKEDIN_PORTRAIT",
    supportedFormats: ["LINKEDIN_PORTRAIT", "IG_PORTRAIT", "IG_SQUARE"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "SUBJECT INSIGHTS", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 145, width: 936, height: 110, text: "NEET Chemistry Performance Report", color: "#0F172A", fontSize: 48, fontWeight: "900" },
      { id: "m-1", type: "metric_card", x: 72, y: 310, width: 936, height: 180, label: "Overall Subject Accuracy", value: "74.2%", subValue: "Calculated from verified student responses", backgroundColor: "#0F172A", color: "#FFFFFF", borderRadius: 24 },
      { id: "list-1", type: "list", x: 72, y: 530, width: 936, height: 520, label: "Top Performing Chapters", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 24, items: [{ label: "Chemical Bonding", value: "84%" }, { label: "Coordination Compounds", value: "79%" }, { label: "Electrochemistry", value: "72%" }, { label: "Thermodynamics", value: "66%" }] },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-chapter-insights",
    name: "Chapter Insights",
    category: "CHAPTER_INSIGHTS",
    description: "Highlight challenging chapters and where students lose marks.",
    defaultFormat: "IG_PORTRAIT",
    supportedFormats: ["LINKEDIN_PORTRAIT", "IG_PORTRAIT", "CAROUSEL"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#EA580C", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 340, height: 48, text: "CHAPTER DIAGNOSTICS", backgroundColor: "#FFF7ED", color: "#EA580C", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 145, width: 936, height: 110, text: "Top 5 Most Challenging Chapters", color: "#0F172A", fontSize: 48, fontWeight: "900" },
      { id: "chart-1", type: "chart_bar", x: 72, y: 310, width: 936, height: 740, label: "Chapter Accuracy (%)", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 24, items: [{ label: "Rotational Motion", value: "38", color: "#EA580C" }, { label: "Ionic Equilibrium", value: "42", color: "#EA580C" }, { label: "Ray Optics", value: "49", color: "#0B5ED7" }, { label: "Plant Physiology", value: "54", color: "#0B5ED7" }] },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-topper-announcement",
    name: "Topper Announcement",
    category: "TOPPER_ANNOUNCEMENT",
    description: "Celebrate verified student rankers with privacy/consent controls.",
    defaultFormat: "IG_SQUARE",
    supportedFormats: ["IG_SQUARE", "LINKEDIN_SQUARE", "IG_STORY", "LINKEDIN_PORTRAIT"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#16A34A", background: "#0F172A", text: "#FFFFFF" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 300, height: 48, text: "ACHIEVER SPOTLIGHT", backgroundColor: "#1E293B", color: "#38BDF8", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 150, width: 936, height: 100, text: "Rank #1 — Top Performer", color: "#FFFFFF", fontSize: 52, fontWeight: "900" },
      { id: "m-1", type: "metric_card", x: 72, y: 310, width: 450, height: 220, label: "Score Achieved", value: "685 / 720", subValue: "Verified Test Score", backgroundColor: "#0B5ED7", color: "#FFFFFF", borderRadius: 24 },
      { id: "m-2", type: "metric_card", x: 558, y: 310, width: 450, height: 220, label: "Accuracy", value: "96.4%", subValue: "Precision Rate", backgroundColor: "#1E293B", color: "#38BDF8", borderRadius: 24 },
      { id: "sub-1", type: "text", x: 72, y: 600, width: 936, height: 80, text: "Test Name • Batch • Atomic Pathshala", color: "#CBD5E1", fontSize: 26, fontWeight: "600" },
      { id: "footer-1", type: "footer", x: 72, y: 940, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#94A3B8", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-student-improvement",
    name: "Student Improvement",
    category: "STUDENT_IMPROVEMENT",
    description: "Showcase measurable score and accuracy progression across comparable tests.",
    defaultFormat: "LINKEDIN_PORTRAIT",
    supportedFormats: ["LINKEDIN_PORTRAIT", "IG_PORTRAIT"],
    colorTheme: { primary: "#16A34A", secondary: "#0F172A", accent: "#0B5ED7", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "STUDENT PROGRESSION", backgroundColor: "#DCFCE7", color: "#16A34A", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 145, width: 936, height: 110, text: "Consistent Effort Drives Measurable Growth", color: "#0F172A", fontSize: 44, fontWeight: "900" },
      { id: "m-1", type: "metric_card", x: 72, y: 310, width: 450, height: 200, label: "First Test Score", value: "420", subValue: "Baseline", backgroundColor: "#F1F5F9", color: "#0F172A", borderRadius: 24 },
      { id: "m-2", type: "metric_card", x: 558, y: 310, width: 450, height: 200, label: "Latest Test Score", value: "585 (+165)", subValue: "Comparable Test", backgroundColor: "#16A34A", color: "#FFFFFF", borderRadius: 24 },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-monthly-growth",
    name: "Monthly Growth Report",
    category: "MONTHLY_GROWTH",
    description: "Atomic Pathshala Monthly Platform Report with verified KPIs.",
    defaultFormat: "LINKEDIN_PORTRAIT",
    supportedFormats: ["LINKEDIN_PORTRAIT", "PDF_A4", "CAROUSEL"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 380, height: 48, text: "MONTHLY PLATFORM REPORT", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 145, width: 936, height: 110, text: "Atomic Pathshala — Platform Growth", color: "#0F172A", fontSize: 46, fontWeight: "900" },
      { id: "m-1", type: "metric_card", x: 72, y: 320, width: 450, height: 190, label: "Registered Students", value: "0", backgroundColor: "#0F172A", color: "#FFFFFF", borderRadius: 24, dataKey: "platform.registeredStudents" },
      { id: "m-2", type: "metric_card", x: 558, y: 320, width: 450, height: 190, label: "Test Attempts", value: "0", backgroundColor: "#0B5ED7", color: "#FFFFFF", borderRadius: 24, dataKey: "platform.testAttempts" },
      { id: "m-3", type: "metric_card", x: 72, y: 540, width: 450, height: 190, label: "Question Bank", value: "0", backgroundColor: "#F8FAFC", color: "#0F172A", borderRadius: 24, dataKey: "platform.questionBankSize" },
      { id: "m-4", type: "metric_card", x: 558, y: 540, width: 450, height: 190, label: "DPP Submissions", value: "0", backgroundColor: "#F8FAFC", color: "#0F172A", borderRadius: 24, dataKey: "platform.dppSubmissions" },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-weekly-learning",
    name: "Weekly Learning Report",
    category: "WEEKLY_LEARNING",
    description: "Weekly student engagement, DPPs, tests, and live attendance summary.",
    defaultFormat: "IG_PORTRAIT",
    supportedFormats: ["IG_PORTRAIT", "LINKEDIN_PORTRAIT", "PDF_A4"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "WEEKLY LEARNING REPORT", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 145, width: 936, height: 110, text: "This Week on Atomic Pathshala", color: "#0F172A", fontSize: 46, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-platform-milestone",
    name: "Platform Milestone",
    category: "PLATFORM_MILESTONE",
    description: "Celebrate verified community and content milestones.",
    defaultFormat: "LINKEDIN_SQUARE",
    supportedFormats: ["LINKEDIN_SQUARE", "IG_SQUARE", "IG_STORY"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#0F172A", text: "#FFFFFF" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 280, height: 48, text: "MILESTONE REACHED", backgroundColor: "#1E293B", color: "#38BDF8", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 200, width: 936, height: 160, text: "10,000+ Verified Questions in Atomic Question Bank", color: "#FFFFFF", fontSize: 54, fontWeight: "900" },
      { id: "sub-1", type: "text", x: 72, y: 400, width: 936, height: 90, text: "Bilingual Hindi & English • Multi-stage QC Verified", color: "#94A3B8", fontSize: 28, fontWeight: "500" },
      { id: "footer-1", type: "footer", x: 72, y: 940, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#CBD5E1", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-feature-showcase",
    name: "Feature Announcement",
    category: "FEATURE_SHOWCASE",
    description: "Showcase a live Atomic Pathshala platform capability.",
    defaultFormat: "LINKEDIN_LANDSCAPE",
    supportedFormats: ["LINKEDIN_LANDSCAPE", "LINKEDIN_PORTRAIT", "IG_PORTRAIT"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 64, y: 56, width: 280, height: 44, text: "PLATFORM FEATURE", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 16, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 64, y: 125, width: 1072, height: 90, text: "Instant Test & Rank Analysis", color: "#0F172A", fontSize: 44, fontWeight: "900" },
      { id: "sub-1", type: "text", x: 64, y: 230, width: 1072, height: 120, text: "Subject-wise accuracy, chapter diagnostics, and NCERT revision plan generated immediately after every mock test.", color: "#475569", fontSize: 24, fontWeight: "500" },
      { id: "footer-1", type: "footer", x: 64, y: 530, width: 1072, height: 56, text: "Atomic Pathshala • atomicpathshala.com", color: "#0B5ED7", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-ai-tech",
    name: "AI Technology Showcase",
    category: "AI_TECH_SHOWCASE",
    description: "Highlight verified AI workflows in Atomic Pathshala.",
    defaultFormat: "LINKEDIN_PORTRAIT",
    supportedFormats: ["LINKEDIN_PORTRAIT", "LINKEDIN_SQUARE", "IG_PORTRAIT"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#0F172A", text: "#FFFFFF" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "ATOMIC AI ENGINE • LIVE", backgroundColor: "#1E293B", color: "#38BDF8", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 160, width: 936, height: 140, text: "Multi-AI Question Quality Control", color: "#FFFFFF", fontSize: 50, fontWeight: "900" },
      { id: "sub-1", type: "text", x: 72, y: 330, width: 936, height: 120, text: "Every question undergoes automated + human SME verification for zero-error NEET & JEE practice.", color: "#CBD5E1", fontSize: 26, fontWeight: "500" },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#94A3B8", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-new-batch",
    name: "New Batch Announcement",
    category: "NEW_BATCH",
    description: "Announce upcoming NEET/JEE batches cleanly.",
    defaultFormat: "IG_PORTRAIT",
    supportedFormats: ["IG_PORTRAIT", "IG_SQUARE", "IG_STORY", "LINKEDIN_PORTRAIT"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 280, height: 48, text: "NEW BATCH OPEN", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 150, width: 936, height: 120, text: "Target NEET 2027 — Foundation Batch", color: "#0F172A", fontSize: 48, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-faculty-intro",
    name: "Faculty Introduction",
    category: "FACULTY_INTRO",
    description: "Introduce Atomic Pathshala educators and subject mentors.",
    defaultFormat: "IG_SQUARE",
    supportedFormats: ["IG_SQUARE", "LINKEDIN_SQUARE", "IG_PORTRAIT"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 280, height: 48, text: "FACULTY SPOTLIGHT", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 150, width: 936, height: 100, text: "Meet Our Subject Experts", color: "#0F172A", fontSize: 48, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 72, y: 940, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-educational-insights",
    name: "Educational Insights",
    category: "EDUCATIONAL_INSIGHTS",
    description: "Data-backed study strategy and exam insights.",
    defaultFormat: "CAROUSEL",
    supportedFormats: ["CAROUSEL", "LINKEDIN_PORTRAIT", "IG_PORTRAIT"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "EDUCATIONAL INSIGHTS", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 150, width: 936, height: 120, text: "Where Are Students Losing Marks?", color: "#0F172A", fontSize: 48, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-product-update",
    name: "Product Update",
    category: "PRODUCT_UPDATE",
    description: "Announce verified app and portal improvements.",
    defaultFormat: "LINKEDIN_LANDSCAPE",
    supportedFormats: ["LINKEDIN_LANDSCAPE", "LINKEDIN_SQUARE", "IG_SQUARE"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 64, y: 56, width: 240, height: 44, text: "PRODUCT UPDATE", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 16, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 64, y: 125, width: 1072, height: 90, text: "What's New in Atomic Pathshala", color: "#0F172A", fontSize: 44, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 64, y: 530, width: 1072, height: 56, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-question-of-the-day",
    name: "Question of the Day",
    category: "QUESTION_OF_THE_DAY",
    description: "Share a bilingual NEET/JEE practice question on Instagram or LinkedIn.",
    defaultFormat: "IG_SQUARE",
    supportedFormats: ["IG_SQUARE", "IG_PORTRAIT", "IG_STORY"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 72, width: 320, height: 48, text: "QUESTION OF THE DAY", backgroundColor: "#EFF6FF", color: "#0B5ED7", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 150, width: 936, height: 140, text: "Test Your Concept — Drop Your Answer Below", color: "#0F172A", fontSize: 44, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 72, y: 940, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
  {
    id: "tpl-exam-prep-tips",
    name: "Exam Preparation Tips",
    category: "EXAM_PREP_TIPS",
    description: "Actionable NEET & JEE exam preparation tips in English & Hindi.",
    defaultFormat: "IG_STORY",
    supportedFormats: ["IG_STORY", "IG_PORTRAIT", "CAROUSEL"],
    colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#16A34A", background: "#FFFFFF", text: "#0F172A" },
    elements: [
      { id: "badge-1", type: "badge", x: 72, y: 120, width: 300, height: 48, text: "EXAM PREP GUIDE", backgroundColor: "#DCFCE7", color: "#16A34A", fontSize: 18, fontWeight: "800", borderRadius: 999 },
      { id: "title-1", type: "text", x: 72, y: 210, width: 936, height: 150, text: "3 Data-Backed Ways to Reduce Negative Marking", color: "#0F172A", fontSize: 48, fontWeight: "900" },
      { id: "footer-1", type: "footer", x: 72, y: 1760, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
    ],
  },
];
