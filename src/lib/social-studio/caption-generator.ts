export type CaptionLanguage = "EN" | "HI" | "HINGLISH";
export type CaptionStyle =
  | "PROFESSIONAL"
  | "EDUCATIONAL"
  | "DATA_DRIVEN"
  | "MOTIVATIONAL"
  | "PRODUCT_FOCUSED"
  | "TECH_FOCUSED";

export interface CaptionGenerationInput {
  title: string;
  category: string;
  language: CaptionLanguage;
  style: CaptionStyle;
  metrics: { label: string; value: string }[];
  notes?: string;
}

export interface GeneratedCaptionOutput {
  linkedinHeadline: string;
  linkedinCaption: string;
  instagramCaption: string;
  shortCopy: string;
  cta: string;
  hashtags: string[];
}

export function generateGroundedCaption(input: CaptionGenerationInput): GeneratedCaptionOutput {
  const metricLines = input.metrics
    .filter((m) => m.label && m.value && m.value !== "Data unavailable")
    .slice(0, 5)
    .map((m) => `• ${m.label}: ${m.value}`)
    .join("\n");

  const metricInline = input.metrics
    .filter((m) => m.label && m.value && m.value !== "Data unavailable")
    .slice(0, 3)
    .map((m) => `${m.label}: ${m.value}`)
    .join(" | ");

  const baseHashtags = ["#AtomicPathshala", "#NEETPreparation", "#JEEPreparation", "#EdTechIndia"];
  const catTagMap: Record<string, string[]> = {
    TEST_PERFORMANCE: ["#MockTestAnalysis", "#NEET2027", "#ExamAnalytics"],
    SUBJECT_PERFORMANCE: ["#Physics", "#Chemistry", "#Biology", "#ConceptMastery"],
    CHAPTER_INSIGHTS: ["#NCERT", "#ChapterAnalysis", "#SmartStudy"],
    TOPPER_ANNOUNCEMENT: ["#StudentAchievement", "#NEETAspirants", "#HardWork"],
    PLATFORM_MILESTONE: ["#EdTech", "#LearningPlatform", "#StudentCommunity"],
    AI_TECH_SHOWCASE: ["#EdTechAI", "#LearningTechnology", "#AtomicAI"],
    FEATURE_SHOWCASE: ["#DigitalLearning", "#OnlineEducation", "#TestPortal"],
  };
  const hashtags = [...baseHashtags, ...(catTagMap[input.category] ?? ["#SmartPreparation"])];

  if (input.language === "HI") {
    const cta = "सटीक विश्लेषण और स्मार्ट तैयारी के लिए आज ही atomicpathshala.com पर जुड़ें।";
    return {
      linkedinHeadline: `${input.title} — Atomic Pathshala डेटा रिपोर्ट`,
      linkedinCaption: [
        `${input.title}`,
        "",
        metricLines ? `मुख्य आँकड़े:\n${metricLines}` : "",
        input.notes ? `\n${input.notes}` : "",
        "",
        "Atomic Pathshala पर हर टेस्ट, DPP और लेक्चर को वास्तविक डेटा के साथ ट्रैक किया जाता है ताकि विद्यार्थी अपनी कमज़ोरियों को समय रहते सुधार सकें।",
        "",
        cta,
      ]
        .filter(Boolean)
        .join("\n"),
      instagramCaption: [
        `${input.title}`,
        metricInline ? `\n${metricInline}` : "",
        "",
        cta,
        "",
        hashtags.join(" "),
      ]
        .filter(Boolean)
        .join("\n"),
      shortCopy: `${input.title}${metricInline ? ` — ${metricInline}` : ""}`,
      cta,
      hashtags,
    };
  }

  if (input.language === "HINGLISH") {
    const cta = "Smart preparation aur real-time test analysis ke liye visit karein atomicpathshala.com.";
    return {
      linkedinHeadline: `${input.title} | Atomic Pathshala Insights`,
      linkedinCaption: [
        `${input.title}`,
        "",
        metricLines ? `Verified Platform Metrics:\n${metricLines}` : "",
        input.notes ? `\n${input.notes}` : "",
        "",
        "Atomic Pathshala par har student ko milta hai accurate test analysis, chapter-wise accuracy tracking aur structured practice.",
        "",
        cta,
      ]
        .filter(Boolean)
        .join("\n"),
      instagramCaption: [
        `${input.title}`,
        metricInline ? `\n${metricInline}` : "",
        "",
        cta,
        "",
        hashtags.join(" "),
      ]
        .filter(Boolean)
        .join("\n"),
      shortCopy: `${input.title}${metricInline ? ` — ${metricInline}` : ""}`,
      cta,
      hashtags,
    };
  }

  // English
  const styleIntro: Record<CaptionStyle, string> = {
    PROFESSIONAL: "Here is a verified performance snapshot from Atomic Pathshala.",
    EDUCATIONAL: "Understanding where marks are won and lost is the foundation of effective exam preparation.",
    DATA_DRIVEN: "Based on verified assessment and learning activity records on Atomic Pathshala:",
    MOTIVATIONAL: "Consistent practice and honest self-analysis turn daily effort into measurable progress.",
    PRODUCT_FOCUSED: "Built to give NEET & JEE aspirants clarity, structure, and real-time feedback:",
    TECH_FOCUSED: "How Atomic Pathshala uses structured analytics and verified AI workflows to support learners:",
  };

  const cta = "Explore structured NEET & JEE preparation at atomicpathshala.com.";

  return {
    linkedinHeadline: `${input.title} — Atomic Pathshala`,
    linkedinCaption: [
      input.title,
      "",
      styleIntro[input.style],
      metricLines ? `\n${metricLines}` : "",
      input.notes ? `\n${input.notes}` : "",
      "",
      cta,
    ]
      .filter(Boolean)
      .join("\n"),
    instagramCaption: [
      input.title,
      metricInline ? `\n${metricInline}` : "",
      "",
      cta,
      "",
      hashtags.join(" "),
    ]
      .filter(Boolean)
      .join("\n"),
    shortCopy: `${input.title}${metricInline ? ` — ${metricInline}` : ""}`,
    cta,
    hashtags,
  };
}
