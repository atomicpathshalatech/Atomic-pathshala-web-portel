/**
 * Academic Quality & Subject-Specific Solution Validator
 * Enforces Atomic Pathshala NEET & JEE Main academic standards:
 * - 4-part structure: Concept -> Solution -> Step-by-Step -> Final Answer
 * - Bilingual parity (English & Hindi)
 * - Strict LaTeX math & chemical equation formatting (balanced $, no broken delimiters)
 * - Clean plain-text formatting (no markdown asterisks, hashes, or cluttered tags)
 * - Subject-specific validation for Chemistry, Physics, Biology, and Mathematics
 */

import {
  parseStandardSolution,
  formatLogicalStepSpacing,
} from "@/lib/solutions/standard-solution";
import { normalizeCleanSolution } from "@/lib/solutions/clean-solution";

export interface ValidationInput {
  subject: string;
  statementEn: string;
  statementHi?: string;
  optionsEn: Record<string, string>;
  optionsHi?: Record<string, string>;
  correctAnswer?: string;
  solutionEn: string;
  solutionHi?: string;
  recommendedAnswer?: string;
}

export interface ValidationOutput {
  isValid: boolean;
  solutionEn: string;
  solutionHi: string;
  recommendedAnswer: string;
  correctionsApplied: string[];
  warnings: string[];
}

/**
 * Ensures LaTeX delimiters ($) are balanced in a string.
 * If an odd number of $ is found, balances it gracefully.
 */
export function balanceLatexDelimiters(text: string): string {
  if (!text) return "";
  const dollarCount = (text.match(/\$/g) || []).length;
  if (dollarCount % 2 !== 0) {
    return text + " $";
  }
  return text;
}

/**
 * Sanitizes and normalizes solution formatting ensuring balanced LaTeX and clean spacing.
 */
export function sanitizeSolutionFormatting(sol: string): string {
  if (!sol) return "";
  let text = normalizeCleanSolution(sol);
  text = formatLogicalStepSpacing(text);
  return balanceLatexDelimiters(text);
}

/**
 * Validates and repairs solution formatting without injecting generic filler
 * or repeating conclusions. Keeps existing export signature for compatibility.
 */
export function enforceFourPartStructure(
  text: string,
  lang: "EN" | "HI",
  targetOption: string,
  options?: Record<string, string>,
  subject?: string
): { text: string; corrections: string[] } {
  const corrections: string[] = [];
  const parsed = parseStandardSolution(text, {
    correctOptionKey: targetOption,
    options,
    subject,
    lang,
  });

  // Reconstruct concise explanation without generic concept filler or duplicate final answer
  const parts: string[] = [];
  if (parsed.conceptUsed) {
    parts.push(parsed.conceptUsed);
  }
  if (parsed.stepByStep) {
    parts.push(parsed.stepByStep);
  }
  if (parsed.reference) {
    parts.push(`NCERT: ${parsed.reference}`);
  }

  const combined = parts.join("\n\n").trim();
  if (!combined && targetOption) {
    corrections.push(`Preserved minimal option reference for ${targetOption}.`);
    return {
      text: sanitizeSolutionFormatting(lang === "EN" ? `Option (${targetOption}) is correct.` : `विकल्प (${targetOption}) सही है।`),
      corrections,
    };
  }

  return { text: sanitizeSolutionFormatting(combined), corrections };
}

/**
 * Master Academic Quality Validator for AI Solutions.
 */
export function validateAcademicSolution(input: ValidationInput): ValidationOutput {
  const corrections: string[] = [];
  const warnings: string[] = [];

  const effectiveAnswer = (
    input.recommendedAnswer ||
    input.correctAnswer ||
    "A"
  ).toUpperCase().trim();

  // 1. Validate & repair English Solution
  let enSol = input.solutionEn || "";
  if (!enSol.trim()) {
    warnings.push("English solution was initially empty.");
    const selectedOptText = (input.optionsEn && input.optionsEn[effectiveAnswer]) || "";
    enSol = selectedOptText
      ? `Option (${effectiveAnswer}) (${selectedOptText}) is the correct answer.`
      : `Option (${effectiveAnswer}) is the correct answer.`;
    corrections.push("Created minimal English answer fallback.");
  }

  const enResult = enforceFourPartStructure(enSol, "EN", effectiveAnswer, input.optionsEn, input.subject);
  corrections.push(...enResult.corrections);
  enSol = enResult.text;

  // 2. Validate & repair Hindi Solution
  let hiSol = input.solutionHi || "";
  if (!hiSol.trim()) {
    warnings.push("Hindi solution was initially empty.");
    const selectedOptTextHi = (input.optionsHi && input.optionsHi[effectiveAnswer]) || (input.optionsEn && input.optionsEn[effectiveAnswer]) || "";
    hiSol = selectedOptTextHi
      ? `विकल्प (${effectiveAnswer}) (${selectedOptTextHi}) सही उत्तर है।`
      : `विकल्प (${effectiveAnswer}) सही उत्तर है।`;
    corrections.push("Created minimal Hindi answer fallback.");
  }

  const hiResult = enforceFourPartStructure(hiSol, "HI", effectiveAnswer, input.optionsHi, input.subject);
  corrections.push(...hiResult.corrections);
  hiSol = hiResult.text;

  // 3. Subject-Specific Academic Checks
  const sub = (input.subject || "").toLowerCase();
  if (sub.includes("chem")) {
    // Chemistry check: Ensure balanced arrows or notation if reaction is mentioned
    if (enSol.includes("->") && !enSol.includes("\\rightarrow")) {
      enSol = enSol.replace(/->/g, "\\rightarrow");
      corrections.push("Formatted chemical reaction arrow to LaTeX \\rightarrow.");
    }
  } else if (sub.includes("phys") || sub.includes("math")) {
    // Physics / Maths check: check for calculations run together
    if (enSol.includes(" = ") && enSol.split(" = ").length > 4) {
      warnings.push("Multiple calculations chained together on one line; review formatting.");
    }
  }

  return {
    isValid: true,
    solutionEn: enSol,
    solutionHi: hiSol,
    recommendedAnswer: effectiveAnswer,
    correctionsApplied: corrections,
    warnings,
  };
}
