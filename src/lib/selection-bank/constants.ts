export const SELECTION_BANK_REFERENCE_TYPES = [
  { value: "NCERT", label: "NCERT" },
  { value: "NCERT_EXEMPLAR", label: "NCERT Exemplar" },
  { value: "MODIFIED_NCERT", label: "Modified NCERT" },
  { value: "MODIFIED_NCERT_EXEMPLAR", label: "Modified NCERT Exemplar" },
  { value: "NEET_PYQ", label: "NEET PYQ" },
  { value: "MODIFIED_NEET_PYQ", label: "Modified NEET PYQ" },
  { value: "JEE_MAIN_PYQ", label: "JEE Main PYQ" },
  { value: "MODIFIED_JEE_MAIN_PYQ", label: "Modified JEE Main PYQ" },
  { value: "JEE_ADVANCED_PYQ", label: "JEE Advanced PYQ" },
  { value: "MODIFIED_JEE_ADVANCED_PYQ", label: "Modified JEE Advanced PYQ" },
  { value: "OTHER", label: "Other Reference" },
] as const;

export type SelectionBankReferenceType = (typeof SELECTION_BANK_REFERENCE_TYPES)[number]["value"];

export const SELECTION_BANK_VERIFICATION_STATUSES = [
  { value: "DRAFT", label: "Draft", color: "slate" },
  { value: "PENDING_VERIFICATION", label: "Pending Verification", color: "amber" },
  { value: "VERIFIED", label: "Verified", color: "emerald" },
  { value: "REJECTED", label: "Rejected", color: "rose" },
] as const;

export type SelectionBankVerificationStatus = (typeof SELECTION_BANK_VERIFICATION_STATUSES)[number]["value"];

export function getReferenceTypeLabel(value?: string | null): string {
  const found = SELECTION_BANK_REFERENCE_TYPES.find((t) => t.value === value);
  return found ? found.label : value || "NCERT";
}

export interface SelectionBankReferenceItem {
  referenceType: string;
  examName?: string | null;
  examYear?: string | null;
  sourceBook?: string | null;
  chapterRef?: string | null;
  topicRef?: string | null;
  pageNumber?: string | null;
  questionNumber?: string | null;
  sourceUrl?: string | null;
  additionalDetails?: string | null;
}

export function formatSelectionBankReference(entry: {
  referenceType?: string | null;
  examName?: string | null;
  examYear?: string | null;
  sourceBook?: string | null;
  chapterRef?: string | null;
  topicRef?: string | null;
  pageNumber?: string | null;
  questionNumber?: string | null;
  additionalDetails?: string | null;
  additionalReferences?: unknown;
}): string {
  const parts: string[] = [getReferenceTypeLabel(entry.referenceType)];
  if (entry.examName) parts.push(entry.examName.trim());
  if (entry.examYear) parts.push(entry.examYear.trim());
  if (entry.sourceBook) parts.push(entry.sourceBook.trim());
  if (entry.chapterRef) parts.push(`Ch: ${entry.chapterRef.trim()}`);
  if (entry.topicRef) parts.push(`Topic: ${entry.topicRef.trim()}`);
  if (entry.pageNumber) parts.push(`Pg ${entry.pageNumber.trim()}`);
  if (entry.questionNumber) parts.push(`Q.${entry.questionNumber.trim()}`);
  if (entry.additionalDetails) parts.push(entry.additionalDetails.trim());
  const extraCount = Array.isArray(entry.additionalReferences) ? entry.additionalReferences.length : 0;
  if (extraCount > 0) parts.push(`+${extraCount} more ref${extraCount > 1 ? "s" : ""}`);
  return parts.filter(Boolean).join(" · ");
}

export function slugifySubject(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
