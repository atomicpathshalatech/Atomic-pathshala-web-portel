export type StudioSectionId =
  | "overview"
  | "test-insights"
  | "subject-chapter"
  | "student-growth"
  | "topper-studio"
  | "platform-growth"
  | "learning-activity"
  | "product-showcase"
  | "ai-showcase"
  | "graphic-designer"
  | "caption-generator"
  | "export-history"
  | "templates"
  | "settings";

export type StudioDatePreset =
  | "today"
  | "yesterday"
  | "7d"
  | "30d"
  | "90d"
  | "this_month"
  | "prev_month"
  | "all_time"
  | "custom";

export interface StudioFilterParams {
  preset: StudioDatePreset;
  from?: string;
  to?: string;
  batchId?: string;
  courseId?: string;
  subject?: string;
  studentClass?: string;
  category?: string; // targetExam / student category
}

export type GraphicFormatId =
  | "LINKEDIN_PORTRAIT"
  | "LINKEDIN_SQUARE"
  | "LINKEDIN_LANDSCAPE"
  | "IG_PORTRAIT"
  | "IG_SQUARE"
  | "IG_STORY"
  | "CAROUSEL"
  | "PDF_A4";

export interface GraphicFormatSpec {
  id: GraphicFormatId;
  label: string;
  platform: "LinkedIn" | "Instagram" | "Carousel" | "PDF";
  width: number;
  height: number;
  aspectLabel: string;
}

export const GRAPHIC_FORMATS: Record<GraphicFormatId, GraphicFormatSpec> = {
  LINKEDIN_PORTRAIT: { id: "LINKEDIN_PORTRAIT", label: "LinkedIn Portrait (4:5)", platform: "LinkedIn", width: 1080, height: 1350, aspectLabel: "1080 × 1350" },
  LINKEDIN_SQUARE: { id: "LINKEDIN_SQUARE", label: "LinkedIn Square (1:1)", platform: "LinkedIn", width: 1080, height: 1080, aspectLabel: "1080 × 1080" },
  LINKEDIN_LANDSCAPE: { id: "LINKEDIN_LANDSCAPE", label: "LinkedIn Landscape", platform: "LinkedIn", width: 1200, height: 627, aspectLabel: "1200 × 627" },
  IG_PORTRAIT: { id: "IG_PORTRAIT", label: "Instagram Feed Portrait", platform: "Instagram", width: 1080, height: 1350, aspectLabel: "1080 × 1350" },
  IG_SQUARE: { id: "IG_SQUARE", label: "Instagram Square", platform: "Instagram", width: 1080, height: 1080, aspectLabel: "1080 × 1080" },
  IG_STORY: { id: "IG_STORY", label: "Instagram Story / Reel Cover", platform: "Instagram", width: 1080, height: 1920, aspectLabel: "1080 × 1920" },
  CAROUSEL: { id: "CAROUSEL", label: "Multi-Slide Carousel (4:5)", platform: "Carousel", width: 1080, height: 1350, aspectLabel: "1080 × 1350" },
  PDF_A4: { id: "PDF_A4", label: "A4 Portrait Report (PDF)", platform: "PDF", width: 1240, height: 1754, aspectLabel: "A4 Portrait" },
};

export type CanvasElementType =
  | "text"
  | "metric_card"
  | "chart_bar"
  | "badge"
  | "image"
  | "divider"
  | "footer"
  | "list";

export interface CanvasElement {
  id: string;
  type: CanvasElementType;
  x: number; // px in canvas coordinate space
  y: number;
  width: number;
  height: number;
  zIndex?: number;
  // Text / Metric / Badge / Footer properties
  text?: string;
  label?: string;
  value?: string;
  subValue?: string;
  color?: string;
  backgroundColor?: string;
  borderColor?: string;
  borderRadius?: number;
  fontSize?: number;
  fontWeight?: "400" | "500" | "600" | "700" | "800" | "900";
  textAlign?: "left" | "center" | "right";
  imageUrl?: string;
  items?: Array<{ label: string; value: string; color?: string }>;
  dataKey?: string;
}

export interface StudioSlideData {
  id: string;
  order: number;
  title: string;
  background: {
    type: "solid" | "gradient";
    value: string;
  };
  elements: CanvasElement[];
}

export type GraphicStatus =
  | "DRAFT"
  | "READY_FOR_REVIEW"
  | "APPROVED"
  | "EXPORTED"
  | "PUBLISHED"
  | "ARCHIVED";

export type TemplateCategory =
  | "TEST_PERFORMANCE"
  | "SUBJECT_PERFORMANCE"
  | "CHAPTER_INSIGHTS"
  | "TOPPER_ANNOUNCEMENT"
  | "STUDENT_IMPROVEMENT"
  | "MONTHLY_GROWTH"
  | "WEEKLY_LEARNING"
  | "PLATFORM_MILESTONE"
  | "FEATURE_SHOWCASE"
  | "AI_TECH_SHOWCASE"
  | "NEW_BATCH"
  | "FACULTY_INTRO"
  | "EDUCATIONAL_INSIGHTS"
  | "PRODUCT_UPDATE"
  | "QUESTION_OF_THE_DAY"
  | "EXAM_PREP_TIPS";
