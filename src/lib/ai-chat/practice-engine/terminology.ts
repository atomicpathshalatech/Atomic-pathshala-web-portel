import { hasDevanagari, isLanguageNeutralOption } from "./bilingual-normalizer";
import type { RichBilingualQuestion } from "./types";

/**
 * Subject-specific NCERT Hindi terminology dictionaries (Phase 4.2).
 * Used both as prompt grounding and for academic terminology validation.
 */
export const NCERT_HINDI_TERMINOLOGY: Record<string, Array<{ en: string; hi: string }>> = {
  Physics: [
    { en: "acceleration", hi: "त्वरण" },
    { en: "velocity", hi: "वेग" },
    { en: "momentum", hi: "संवेग" },
    { en: "impulse", hi: "आवेग" },
    { en: "torque", hi: "बल आघूर्ण" },
    { en: "angular momentum", hi: "कोणीय संवेग" },
    { en: "inertia", hi: "जड़त्व" },
    { en: "gravitation", hi: "गुरुत्वाकर्षण" },
    { en: "electric field", hi: "विद्युत क्षेत्र" },
    { en: "magnetic flux", hi: "चुंबकीय फ्लक्स" },
    { en: "capacitance", hi: "धारिता" },
    { en: "resistance", hi: "प्रतिरोध" },
    { en: "inductance", hi: "प्रेरकत्व" },
    { en: "refraction", hi: "अपवर्तन" },
    { en: "diffraction", hi: "विवर्तन" },
    { en: "interference", hi: "व्यतिकरण" },
    { en: "entropy", hi: "एन्ट्रॉपी" },
    { en: "thermodynamics", hi: "ऊष्मागतिकी" },
    { en: "work", hi: "कार्य" },
    { en: "energy", hi: "ऊर्जा" },
  ],
  Chemistry: [
    { en: "enthalpy", hi: "एन्थैल्पी" },
    { en: "entropy", hi: "एन्ट्रॉपी" },
    { en: "equilibrium", hi: "साम्यावस्था" },
    { en: "catalyst", hi: "उत्प्रेरक" },
    { en: "oxidation", hi: "ऑक्सीकरण" },
    { en: "reduction", hi: "अपचयन" },
    { en: "electrolysis", hi: "विद्युत अपघटन" },
    { en: "hybridization", hi: "संकरण" },
    { en: "isomerism", hi: "समावयवता" },
    { en: "electronegativity", hi: "विद्युत ऋणात्मकता" },
    { en: "molarity", hi: "मोलरता" },
    { en: "molality", hi: "मोललता" },
    { en: "osmotic pressure", hi: "परासरण दाब" },
    { en: "coordination compound", hi: "उपसहसंयोजन यौगिक" },
    { en: "nucleophile", hi: "नाभिकरागी" },
    { en: "electrophile", hi: "इलेक्ट्रॉनरागी" },
    { en: "polymer", hi: "बहुलक" },
    { en: "activation energy", hi: "सक्रियण ऊर्जा" },
  ],
  Biology: [
    { en: "photosynthesis", hi: "प्रकाश संश्लेषण" },
    { en: "respiration", hi: "श्वसन" },
    { en: "mitosis", hi: "समसूत्री विभाजन" },
    { en: "meiosis", hi: "अर्धसूत्री विभाजन" },
    { en: "transcription", hi: "अनुलेखन" },
    { en: "translation", hi: "रूपांतरण" },
    { en: "replication", hi: "प्रतिकृति" },
    { en: "chromosome", hi: "गुणसूत्र" },
    { en: "enzyme", hi: "एन्जाइम" },
    { en: "hormone", hi: "हार्मोन" },
    { en: "osmosis", hi: "परासरण" },
    { en: "transpiration", hi: "वाष्पोत्सर्जन" },
    { en: "fertilization", hi: "निषेचन" },
    { en: "pollination", hi: "परागण" },
    { en: "ecosystem", hi: "पारितंत्र" },
    { en: "biodiversity", hi: "जैव विविधता" },
    { en: "immunity", hi: "प्रतिरक्षा" },
    { en: "neuron", hi: "तंत्रिका कोशिका" },
  ],
};

export function formatTerminologyHint(subject: string): string {
  const key = Object.keys(NCERT_HINDI_TERMINOLOGY).find(
    (k) => k.toLowerCase() === subject.trim().toLowerCase()
  );
  const entries = key ? NCERT_HINDI_TERMINOLOGY[key]! : [];
  if (entries.length === 0) return "";
  return entries.map((e) => `${e.en} = ${e.hi}`).join(" | ");
}

const NUMBER_TOKEN_RE = /(?<![A-Za-z0-9_])[-+]?\d+(?:\.\d+)?/g;
const CHEM_FORMULA_RE = /\b(?:[A-Z][a-z]?\d*)+\d(?:[A-Z][a-z]?\d*)*(?:[+-])?\b/g;
const NEGATION_EN_RE = /\b(?:not|incorrect|false|except|never|neither|nor)\b/i;
const NEGATION_HI_RE = /(?:नहीं|गलत|असत्य|सिवाय|छोड़कर|अलावा|न\s+तो)/;

const UNICODE_DIGIT_MAP: Record<string, string> = {
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4",
  "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9",
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

function normalizeDigitsAndSubscripts(text: string): string {
  return text.replace(/[₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹०-९]/g, (ch) => UNICODE_DIGIT_MAP[ch] ?? ch);
}

export interface HindiIntegrityResult {
  valid: boolean;
  reasons: string[];
}

/**
 * Validates Hindi academic integrity against the canonical English source:
 * - Hindi text contains Devanagari (unless language-neutral)
 * - Numerical values are preserved (including Devanagari digits & subscripts)
 * - Chemical formulas are preserved (including Unicode subscripts like H₂O / H₂SO₄)
 * - Negation / EXCEPT meaning is preserved
 */
export function validateHindiAcademicIntegrity(
  enText: string,
  hiText: string,
  opts: { allowLanguageNeutral?: boolean } = {}
): HindiIntegrityResult {
  const reasons: string[] = [];
  const en = (enText || "").trim();
  const hi = (hiText || "").trim();

  if (!hi) {
    return { valid: false, reasons: ["Missing Hindi text"] };
  }

  if (opts.allowLanguageNeutral && isLanguageNeutralOption(hi)) {
    // Still verify numbers/formulas match if present
  } else if (!hasDevanagari(hi)) {
    reasons.push("Hindi text lacks Devanagari script (English copied or transliterated)");
  }

  // 1. Preserve numerical values & chemical formulas (normalizing Unicode subscripts/superscripts & Devanagari digits)
  if (en) {
    const enNorm = normalizeDigitsAndSubscripts(en);
    const hiNorm = normalizeDigitsAndSubscripts(hi);

    const enNumbers = (enNorm.match(NUMBER_TOKEN_RE) ?? []).filter((n) => n.length >= 2 || enNorm.includes("."));
    const hiNumberList = hiNorm.match(NUMBER_TOKEN_RE) ?? [];
    const hiNumbers = new Set(hiNumberList);
    const hiNumericValues = new Set(hiNumberList.map((n) => Number(n)).filter((n) => Number.isFinite(n)));
    for (const num of enNumbers) {
      const clean = num.replace(/^\+/, "");
      const numVal = Number(clean);
      if (!hiNumbers.has(clean) && !hiNorm.includes(clean) && !(Number.isFinite(numVal) && hiNumericValues.has(numVal))) {
        reasons.push(`Numerical value "${clean}" missing or altered in Hindi translation`);
        break;
      }
    }

    // 2. Preserve chemical formulas (H2O, CO2, H2SO4, NH3, CH4, etc., matching H₂O / H₂SO₄ as well)
    const enFormulas = enNorm.match(CHEM_FORMULA_RE) ?? [];
    for (const formula of enFormulas) {
      if (!hiNorm.includes(formula)) {
        reasons.push(`Chemical formula "${formula}" missing or altered in Hindi translation`);
        break;
      }
    }

    // 3. Preserve negation / EXCEPT polarity
    if (NEGATION_EN_RE.test(en) && !NEGATION_HI_RE.test(hi)) {
      reasons.push("Negation/EXCEPT polarity in English stem is missing in Hindi translation");
    }
  }

  return {
    valid: reasons.length === 0,
    reasons,
  };
}

/**
 * Normalizes a RichBilingualQuestion into the Phase 4.1 mandatory bilingual data contract.
 */
export interface CanonicalBilingualContract {
  questionId: string;
  questionType: string;
  subject: string;
  languageAvailability: Array<"en" | "hi">;
  stem: {
    en: string;
    hi: string;
  };
  options: Array<{
    id: "A" | "B" | "C" | "D";
    en: string;
    hi: string;
  }>;
  correctAnswer: "A" | "B" | "C" | "D";
  sourceReference: {
    ncertReference?: string;
    pyqConceptRef?: string;
    chapter?: string;
    topic?: string;
  };
  validationStatus: "PENDING" | "VALIDATED" | "PARTIAL" | "REJECTED";
}

export function toCanonicalBilingualContract(
  q: RichBilingualQuestion,
  validationStatus: "PENDING" | "VALIDATED" | "PARTIAL" | "REJECTED" = "VALIDATED"
): CanonicalBilingualContract {
  const enStem = (q.textEn || q.text || q.assertionEn || q.assertionText || "").trim();
  const hiStem = (q.textHi || q.assertionHi || "").trim();
  const enOpts = q.optionsEn && q.optionsEn.length === 4 ? q.optionsEn : q.options || [];
  const hiOpts = q.optionsHi && q.optionsHi.length === 4 ? q.optionsHi : [];
  const hasHiStem = Boolean(hiStem && hasDevanagari(hiStem));
  const hasHiOpts =
    hiOpts.length === 4 &&
    hiOpts.every((o) => Boolean(o?.trim()) && (hasDevanagari(o) || isLanguageNeutralOption(o)));
  const langAvail: Array<"en" | "hi"> = hasHiStem && hasHiOpts ? ["en", "hi"] : ["en"];
  const labels: Array<"A" | "B" | "C" | "D"> = ["A", "B", "C", "D"];

  return {
    questionId: q.canonicalId || q.id,
    questionType: q.questionType || "single_correct",
    subject: q.subject,
    languageAvailability: langAvail,
    stem: {
      en: enStem,
      hi: hiStem,
    },
    options: labels.map((id, idx) => ({
      id,
      en: (enOpts[idx] || "").trim(),
      hi: (hiOpts[idx] || "").trim(),
    })),
    correctAnswer: labels[Math.max(0, Math.min(3, q.correctIndex ?? 0))]!,
    sourceReference: {
      ncertReference: q.ncertReference,
      pyqConceptRef: q.pyqConceptRef,
      chapter: q.chapter,
      topic: q.topic,
    },
    validationStatus,
  };
}
