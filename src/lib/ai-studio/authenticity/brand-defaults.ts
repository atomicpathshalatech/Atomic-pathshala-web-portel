import "server-only";
import { prisma } from "@/lib/prisma";

export const DEFAULT_ATOMIC_BRAND_PROFILE = {
  brandName: "Atomic Pathshala",
  tagline: "Learn • Explore • Excel",
  audience: [
    "NEET UG students",
    "NEET 2027 aspirants",
    "Class 11 students",
    "Class 12 students",
    "NEET droppers",
  ],
  subjects: ["Chemistry", "Physics", "Biology", "NEET preparation", "Boards preparation"],
  subjectColors: {
    Chemistry: "#16a34a", // Green
    Physics: "#0284c7", // Blue
    Biology: "#9333ea", // Purple
  },
  visualPreferences: {
    primaryColor: "#0050cb",
    secondaryColor: "#00ccf9",
    accentColor: "#f97316",
    textOnBlue: "#ffffff",
    darkThumbnailBackground: "#0B0E14",
    style: "Blue-based branding, white text on blue, premium educational design, black-background thumbnails where appropriate, high contrast, mobile-first readability",
  },
  toneRules: [
    "Educational, concept-first, and NCERT-aligned",
    "Student-focused, direct, and accessible",
    "Motivational when appropriate without empty hype",
    "Professional and trustworthy",
    "Hindi, Hinglish (Roman script), and English compatible",
  ],
  avoidedPhrases: [
    "In today's fast-paced digital world",
    "Unlock your true potential",
    "Revolutionary game-changing secret",
    "Dive into the world of",
    "Without further ado",
    "Like, share, and subscribe guys",
  ],
  preferredTerms: [
    "Atomic Pathshala",
    "NEET UG",
    "NCERT",
    "Concept clarity",
    "PYQ",
    "Firoz Sir",
  ],
  ctaTemplates: [
    "Atomic Pathshala app par complete notes aur practice tests available hain.",
    "Join our upcoming NEET batch on Atomic Pathshala — Learn • Explore • Excel.",
    "Download the Atomic Pathshala app for structured NCERT & PYQ practice.",
  ],
};

export async function ensureDefaultBrandStyleProfile(userId?: string) {
  const existing = await prisma.brandStyleProfile.findFirst({
    where: { isDefault: true },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return existing;

  return prisma.brandStyleProfile.create({
    data: {
      brandName: DEFAULT_ATOMIC_BRAND_PROFILE.brandName,
      tagline: DEFAULT_ATOMIC_BRAND_PROFILE.tagline,
      audience: DEFAULT_ATOMIC_BRAND_PROFILE.audience,
      subjects: DEFAULT_ATOMIC_BRAND_PROFILE.subjects,
      subjectColors: DEFAULT_ATOMIC_BRAND_PROFILE.subjectColors,
      visualPreferences: DEFAULT_ATOMIC_BRAND_PROFILE.visualPreferences,
      toneRules: DEFAULT_ATOMIC_BRAND_PROFILE.toneRules,
      avoidedPhrases: DEFAULT_ATOMIC_BRAND_PROFILE.avoidedPhrases,
      preferredTerms: DEFAULT_ATOMIC_BRAND_PROFILE.preferredTerms,
      ctaTemplates: DEFAULT_ATOMIC_BRAND_PROFILE.ctaTemplates,
      isDefault: true,
      createdById: userId ?? null,
    },
  });
}

export const DEFAULT_CREATOR_VOICE_PRESETS = [
  {
    name: "Firoz Sir – Teaching Style",
    description: "Concept-first, calm, direct, and encouraging NEET/Board teaching voice in natural Hinglish (Roman script).",
    preferredLanguage: "Hinglish – English Script Only",
    hindiEnglishRatio: "45% Hindi / 55% English",
    romanHindiPreference: true,
    sentenceLength: "Varied (Short direct statements + clear explanatory sentences)",
    formality: "Semi-Formal & Mentor-like",
    conversationalLevel: "High",
    humor: "Light, classroom-relatable",
    teachingTone: "Concept-first, NCERT-grounded, step-by-step clarity",
    marketingTone: "Honest, outcome-focused, zero hype",
    preferredVocabulary: ["concept", "NCERT", "PYQ", "samajhte hain", "dhyaan se dekho", "exam mein", "revision"],
    avoidedVocabulary: ["game-changer", "mind-blowing", "guaranteed rank", "secret hack"],
    ctaStyle: "Gentle, helpful reminder to practice or check the Atomic Pathshala app",
    emojiUsage: "Minimal (0-2 purposeful emojis max)",
    formattingPreference: "Short readable paragraphs, clean structure without excessive bullets",
    commonExpressions: ["Aaj ke session mein", "Ek important baat", "Chalo isko simple tareeke se samajhte hain"],
    writingRhythm: "Starts with the core point, builds intuition, connects to NEET exam pattern.",
    isDefault: true,
  },
  {
    name: "Atomic Pathshala – Marketing Style",
    description: "Clear, credible, student-first promotional copy for batches, test series, and announcements.",
    preferredLanguage: "English + Hinglish Mixed",
    hindiEnglishRatio: "25% Hindi / 75% English",
    romanHindiPreference: true,
    sentenceLength: "Crisp & Scannable",
    formality: "Professional yet Warm",
    conversationalLevel: "Medium",
    humor: "Minimal",
    teachingTone: "Structured & Academic",
    marketingTone: "Value-led, transparent, credible",
    preferredVocabulary: ["structured", "NCERT-aligned", "live classes", "doubt support", "Atomic Pathshala"],
    avoidedVocabulary: ["hurry up", "last chance ever", "100% guaranteed selection", "revolutionary"],
    ctaStyle: "Direct link or app action with clear batch/date details",
    emojiUsage: "Minimal & Structured",
    formattingPreference: "Clear headline, concise value points, direct CTA",
    commonExpressions: ["Designed for serious NEET aspirants", "Learn • Explore • Excel"],
    writingRhythm: "Direct benefit, clear structure, honest call to action.",
    isDefault: false,
  },
  {
    name: "Atomic Pathshala – Student Communication",
    description: "Friendly, clear WhatsApp and app announcements for Class 11, 12, and NEET dropper students.",
    preferredLanguage: "Hinglish – English Script Only",
    hindiEnglishRatio: "50% Hindi / 50% English",
    romanHindiPreference: true,
    sentenceLength: "Short & Direct",
    formality: "Friendly & Clear",
    conversationalLevel: "High",
    humor: "Warm",
    teachingTone: "Supportive mentor",
    marketingTone: "Informative",
    preferredVocabulary: ["students", "class", "schedule", "notes", "test", "doubt"],
    avoidedVocabulary: ["dear esteemed", "hereby informed", "synergy"],
    ctaStyle: "Simple action step (join on time, download PDF, attempt test)",
    emojiUsage: "Minimal (1-2 icons for readability)",
    formattingPreference: "Compact WhatsApp-friendly blocks",
    commonExpressions: ["Sabhi students dhyaan dein", "Aaj ki class time par join karein"],
    writingRhythm: "Quick greeting, key update, timing/link, encouraging sign-off.",
    isDefault: false,
  },
];

export async function ensureDefaultCreatorVoiceProfiles(userId: string) {
  const count = await prisma.creatorVoiceProfile.count({
    where: { createdById: userId },
  });
  if (count > 0) {
    return prisma.creatorVoiceProfile.findMany({
      where: { createdById: userId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });
  }

  await prisma.creatorVoiceProfile.createMany({
    data: DEFAULT_CREATOR_VOICE_PRESETS.map((p) => ({
      ...p,
      createdById: userId,
    })),
  });

  return prisma.creatorVoiceProfile.findMany({
    where: { createdById: userId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
}
