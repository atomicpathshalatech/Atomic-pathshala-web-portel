const DEVANAGARI_RE = /[\u0900-\u097F]/;

/**
 * Standard NEET/JEE structural option templates that frequently appear in English
 * inside legacy Hindi QuestionBank rows. Mapped deterministically so both
 * English and Hindi render accurately without fabricating science content.
 */
const STANDARD_OPTION_TRANSLATIONS: Array<{
  pattern: RegExp;
  en: string;
  hi: string;
}> = [
  {
    pattern: /^(both\s+)?statements?\s*i\s*(and|&)\s*(statement\s*)?ii\s*(both\s*)?are\s*correct\.?$/i,
    en: "Statement I and II both are correct",
    hi: "कथन I और II दोनों सही हैं",
  },
  {
    pattern: /^(both\s+)?statements?\s*i\s*(and|&)\s*(statement\s*)?ii\s*(both\s*)?are\s*(incorrect|wrong|false)\.?$/i,
    en: "Statement I and II both are incorrect",
    hi: "कथन I और II दोनों गलत हैं",
  },
  {
    pattern: /^only\s*statement\s*i\s*is\s*correct\.?$/i,
    en: "Only Statement I is correct",
    hi: "केवल कथन I सही है",
  },
  {
    pattern: /^only\s*statement\s*ii\s*is\s*correct\.?$/i,
    en: "Only Statement II is correct",
    hi: "केवल कथन II सही है",
  },
  {
    pattern: /^statement\s*i\s*is\s*(correct|true)[,;]?\s*(but|and)\s*statement\s*ii\s*is\s*(incorrect|false|wrong)\.?$/i,
    en: "Statement I is correct, but Statement II is incorrect",
    hi: "कथन I सही है, लेकिन कथन II गलत है",
  },
  {
    pattern: /^statement\s*i\s*is\s*(incorrect|false|wrong)[,;]?\s*(but|and)\s*statement\s*ii\s*is\s*(correct|true)\.?$/i,
    en: "Statement I is incorrect, but Statement II is correct",
    hi: "कथन I गलत है, लेकिन कथन II सही है",
  },
  {
    pattern: /^both\s*\(?a\)?\s*(and|&)\s*\(?r\)?\s*are\s*(correct|true)\s*(and|,)\s*\(?r\)?\s*is\s*the\s*correct\s*explanation\s*of\s*\(?a\)?\.?$/i,
    en: "Both A and R are correct and R is the correct explanation of A",
    hi: "A और R दोनों सही हैं और R, A की सही व्याख्या है",
  },
  {
    pattern: /^both\s*\(?a\)?\s*(and|&)\s*\(?r\)?\s*are\s*(correct|true)\s*(but|,)\s*\(?r\)?\s*is\s*not\s*the\s*correct\s*explanation\s*of\s*\(?a\)?\.?$/i,
    en: "Both A and R are correct, but R is not the correct explanation of A",
    hi: "A और R दोनों सही हैं, लेकिन R, A की सही व्याख्या नहीं है",
  },
  {
    pattern: /^\(?a\)?\s*is\s*(correct|true)[,;]?\s*(but|and)\s*\(?r\)?\s*is\s*(incorrect|false|wrong)\.?$/i,
    en: "A is correct, but R is incorrect",
    hi: "A सही है, लेकिन R गलत है",
  },
  {
    pattern: /^\(?a\)?\s*is\s*(incorrect|false|wrong)[,;]?\s*(but|and)\s*\(?r\)?\s*is\s*(correct|true)\.?$/i,
    en: "A is incorrect, but R is correct",
    hi: "A गलत है, लेकिन R सही है",
  },
  {
    pattern: /^both\s*\(?a\)?\s*(and|&)\s*\(?r\)?\s*are\s*(incorrect|false|wrong)\.?$/i,
    en: "Both A and R are incorrect",
    hi: "A और R दोनों गलत हैं",
  },
  {
    pattern: /^assertion\s+is\s+(correct|true)[,;]\s*reason\s+is\s+(correct|true)[,;]\s*reason\s+is\s+(a\s+)?correct\s+explanation\s+(for|of)\s+assertion\.?$/i,
    en: "Assertion is correct, Reason is correct, Reason is a correct explanation for Assertion",
    hi: "अभिकथन और कारण दोनों सही हैं और कारण अभिकथन की सही व्याख्या है",
  },
  {
    pattern: /^assertion\s+is\s+(correct|true)[,;]\s*reason\s+is\s+(correct|true)[,;]\s*reason\s+is\s+not\s+(a\s+)?correct\s+explanation\s+(for|of)\s+assertion\.?$/i,
    en: "Assertion is correct, Reason is correct, Reason is not a correct explanation for Assertion",
    hi: "अभिकथन और कारण दोनों सही हैं लेकिन कारण अभिकथन की सही व्याख्या नहीं है",
  },
  {
    pattern: /^only\s+one(\s+statement|\s+pair)?(\s+is\s+correct)?\.?$/i,
    en: "Only one",
    hi: "केवल एक",
  },
  {
    pattern: /^only\s+two(\s+statements|\s+pairs)?(\s+are\s+correct)?\.?$/i,
    en: "Only two",
    hi: "केवल दो",
  },
  {
    pattern: /^only\s+three(\s+statements|\s+pairs)?(\s+are\s+correct)?\.?$/i,
    en: "Only three",
    hi: "केवल तीन",
  },
  {
    pattern: /^all\s+four(\s+statements|\s+pairs)?(\s+are\s+correct)?\.?$/i,
    en: "All four",
    hi: "सभी चार",
  },
  {
    pattern: /^all\s+of\s+(the\s+above|these)\.?$/i,
    en: "All of the above",
    hi: "उपरोक्त सभी",
  },
  {
    pattern: /^none\s+of\s+(the\s+above|these)\.?$/i,
    en: "None of the above",
    hi: "उपरोक्त में से कोई नहीं",
  },
];

export function hasDevanagari(text: string | null | undefined): boolean {
  return typeof text === "string" && DEVANAGARI_RE.test(text);
}

/**
 * Returns true if an option is language-neutral (numbers, units, chemical
 * formulas, match-column codes like `(A-S), (B-R), (C-Q), (D-P)`, codons, etc.)
 * rather than untranslated English prose.
 */
export function isLanguageNeutralOption(opt: string): boolean {
  const s = opt.trim();
  if (!s) return false;
  if (hasDevanagari(s)) return true;

  // Match-column code patterns like "(A-S), (B-R), (C-Q), (D-P)" or "A-1, B-2, C-3, D-4"
  const strippedMatchCodes = s
    .replace(/\(?[A-Da-d]\s*[-–—:=→]\s*[P-Tp-t0-9ivxIVX]+\)?/g, "")
    .replace(/[,;\s()[\]]+/g, "");
  if (strippedMatchCodes.length === 0) return true;

  // Numbers, percentages, scientific notation, math/chemical symbols & units
  const strippedNumeric = s
    .replace(/[-+]?\d+(?:\.\d+)?(?:\s*[×x*]\s*10\^?[-+]?\d+)?/g, "")
    .replace(/\b(?:mol|kg|g|mg|cm|mm|nm|pm|km|m|s|ms|ns|Hz|kHz|MHz|J|kJ|cal|kcal|K|°C|atm|bar|Pa|kPa|V|mV|A|mA|Ω|W|C|N|L|mL|M|N|pH|pKa|pKb|eV|MeV|amu|u|D|G|T|Hz)\b/g, "")
    .replace(/[%°^*/+=<>()[\]{}.,:;_\-\s×÷±≈≤≥→←⇌]/g, "");
  if (strippedNumeric.length <= 2) return true;

  // Short chemical formulas / codons (all-caps or element-digit tokens like CO2, SO2, AUG, UAA, NaCl)
  const words = s.match(/[A-Za-z]{4,}/g) ?? [];
  // Ignore common units/acronyms/chemical names in parentheses if there are 0 prose words >= 4 chars
  if (words.length === 0) return true;

  return false;
}

export function translateStandardOptionToHindi(
  opt: string
): { en: string; hi: string } | null {
  const trimmed = opt.trim();
  for (const entry of STANDARD_OPTION_TRANSLATIONS) {
    if (entry.pattern.test(trimmed)) {
      return { en: entry.en, hi: entry.hi };
    }
  }
  return null;
}

const STANDARD_HINDI_STEMS: Array<{ pattern: RegExp; en: string }> = [
  {
    pattern: /^निम्नलिखित\s+कथनों\s+पर\s+विचार\s+(?:करें|कीजिए)[:：]?$/i,
    en: "Consider the following statements:",
  },
  {
    pattern: /^निम्नलिखित\s+कथनों\s+का\s+मूल्यांकन\s+(?:करें|कीजिए)[:：]?$/i,
    en: "Evaluate the following statements:",
  },
  {
    pattern: /^(?:निम्नलिखित\s+)?स्तंभ\s*I\s*(?:और|को)\s*स्तंभ\s*II\s*(?:का|से)\s*(?:मिलान|सुमेलित)\s*(?:करें|कीजिए)[:：]?$/i,
    en: "Match Column I with Column II:",
  },
  {
    pattern: /^निम्नलिखित\s+स्तंभों\s+का\s+मिलान\s+(?:करें|कीजिए)[:：]?$/i,
    en: "Match the following columns:",
  },
];

export function translateStandardStemToEnglish(stemHi: string): string | null {
  const trimmed = stemHi.trim();
  for (const entry of STANDARD_HINDI_STEMS) {
    if (entry.pattern.test(trimmed)) return entry.en;
  }
  return null;
}

export function normalizeBilingualOptions(
  optionsEn: string[],
  optionsHi?: string[]
): {
  optionsEn: string[];
  optionsHi: string[];
  allOptionsBilingualReady: boolean;
} {
  const outEn: string[] = [];
  const outHi: string[] = [];
  let ready = optionsEn.length === 4;

  for (let i = 0; i < optionsEn.length; i++) {
    const rawEn = (optionsEn[i] ?? "").trim();
    const rawHi = (optionsHi?.[i] ?? "").trim();

    // Case 1: rawHi explicitly has Devanagari
    if (rawHi && hasDevanagari(rawHi)) {
      outEn.push(rawEn || rawHi);
      outHi.push(rawHi);
      continue;
    }

    // Case 2: Standard NEET/JEE structural English option (e.g. Statement I & II, Assertion-Reason)
    const mapped = translateStandardOptionToHindi(rawEn || rawHi);
    if (mapped) {
      outEn.push(mapped.en);
      outHi.push(mapped.hi);
      continue;
    }

    // Case 3: Language-neutral option (numbers, formulas, match codes, codons)
    if (isLanguageNeutralOption(rawEn || rawHi)) {
      const val = rawEn || rawHi;
      outEn.push(val);
      outHi.push(val);
      continue;
    }

    // Otherwise: untranslated English prose
    outEn.push(rawEn);
    outHi.push(rawHi || rawEn);
    ready = false;
  }

  return {
    optionsEn: outEn,
    optionsHi: outHi,
    allOptionsBilingualReady: ready && outEn.length === 4 && outHi.length === 4,
  };
}
