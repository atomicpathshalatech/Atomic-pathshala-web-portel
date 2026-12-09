/**
 * Clean, concise solution formatter & normalizer.
 * Strips unnecessary Markdown headings (### 1. Concept Used, etc.),
 * excessive **bold** wrappers, and horizontal separators while
 * preserving LaTeX ($...$), chemical formulas, reaction arrows, and units.
 */

const CANONICAL_HEADING_RE =
  /^[ \t]*(?:#{1,6}\s*|\*\*)?(?:[1-6][.)]?\s*)?(?:Correct\s*Answer|Concept\s*(?:Used|Theory)?|Step-by-Step\s*(?:Solution|Analysis)?|Detailed\s*(?:Explanation|Solution)|Option(?:-wise)?\s*(?:Analysis|Explanation)|Key\s*Takeaways?(?:\s*&\s*Tips)?|Final\s*Answer|Conclusion|सही\s*उत्तर|प्रयुक्त\s*अवधारणा|अवधारणा|सिद्धांत|चरण-दर-चरण\s*हल|चरणबद्ध\s*हल|विकल्प\s*विश्लेषण|मुख्य\s*बिंदु|हल|अंतिम\s*उत्तर)(?:\s*\([^)\n]*\))?\s*:?(?:\*\*)?[ \t]*$/gim;

export function normalizeCleanSolution(raw: string | null | undefined): string {
  if (!raw) return "";
  let text = String(raw).replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  // 1. Remove redundant canonical Markdown heading lines (preserve content below them)
  text = text.replace(CANONICAL_HEADING_RE, "");

  // 2. Remove remaining leading Markdown hashes (e.g. "### Heading") without touching "#" inside text
  text = text.replace(/^[ \t]*#{1,6}\s+/gm, "");

  // 3. Remove horizontal rule lines (---, ***, ___)
  text = text.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, "");

  // 4. Strip **bold** and *italic* wrappers outside $...$ math blocks
  const parts = text.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
  text = parts
    .map((part, idx) => {
      // Odd indices are math delimiters — leave untouched
      if (idx % 2 === 1) return part;
      return part
        .replace(/\*\*([^*]+?)\*\*/g, "$1")
        .replace(/(?<![\w*])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?![\w*])/g, "$1");
    })
    .join("");

  // 5. Collapse 3+ newlines into 2 and trim each line's trailing spaces
  text = text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}
