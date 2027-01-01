/**
 * The ONLY fields a question may carry to a student's device while a test is in
 * progress (Problem 5). The correct answer (`correctOptionIds`) and the
 * `solution` must never be sent before results are released, so both exam-room
 * render paths (live attempt page and re-attempt loader) project their question
 * objects through `pickStudentExamQuestion`, which whitelists these fields and
 * drops everything else — a defensive guarantee that survives future edits.
 */
export const STUDENT_QUESTION_FIELDS = [
  "id",
  "order",
  "subject",
  "body",
  "type",
  "optionA",
  "optionB",
  "optionC",
  "optionD",
  "bodyHi",
  "optionAHi",
  "optionBHi",
  "optionCHi",
  "optionDHi",
  "imageUrl",
  "camDrawData",
  "mySelection",
] as const;

export type StudentExamQuestionField = (typeof STUDENT_QUESTION_FIELDS)[number];

export type StudentExamQuestion = {
  id: string;
  order: number;
  subject: string;
  body: string;
  type: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  bodyHi: string | null;
  optionAHi: string | null;
  optionBHi: string | null;
  optionCHi: string | null;
  optionDHi: string | null;
  imageUrl: string | null;
  camDrawData: unknown;
  mySelection: string | null;
};

/**
 * Whitelists a built exam-room question to the student-safe fields only. Any
 * `correctOptionIds`, `solution`, or other field is dropped — the student's
 * device never receives the answer or solution before results are out.
 */
export function pickStudentExamQuestion(q: Record<string, unknown>): StudentExamQuestion {
  const out: Record<string, unknown> = {};
  for (const key of STUDENT_QUESTION_FIELDS) {
    out[key] = q[key];
  }
  return out as StudentExamQuestion;
}
