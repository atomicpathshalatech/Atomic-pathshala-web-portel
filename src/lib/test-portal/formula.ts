import katex from "katex";
import "katex/contrib/mhchem";

type Segment = {
  type: "text" | "inline" | "block" | "image" | "bold" | "italic" | "heading";
  content: string;
  width?: string;
  level?: number;
};

function getBracedArg(str: string, pos: number): { arg: string; nextPos: number } | null {
  if (pos >= str.length || str[pos] !== "{") return null;
  let depth = 0;
  const start = pos + 1;
  for (let i = pos; i < str.length; i++) {
    if (str[i] === "{") depth++;
    else if (str[i] === "}") {
      depth--;
      if (depth === 0) return { arg: str.slice(start, i), nextPos: i + 1 };
    }
  }
  return null;
}

/**
 * Adds authentic vertical bond lines (|) to \underset/\overset chemical
 * structures so branches render connected. No-op for math without such
 * structures, so it is safe to call on every KaTeX fragment. Shared by the
 * live preview and the PDF renderer so both show chemistry identically.
 */
export function enhanceChemicalBonds(latex: string): string {
  if (!latex || (!latex.includes("\\underset") && !latex.includes("\\overset"))) return latex;
  let result = "";
  let i = 0;
  while (i < latex.length) {
    if (latex.startsWith("\\underset", i)) {
      const b1 = getBracedArg(latex, i + 8);
      if (b1) {
        const b2 = getBracedArg(latex, b1.nextPos);
        if (b2) {
          const inner = b2.arg.trim();
          if (inner.startsWith("\\overset")) {
            const topArg = getBracedArg(inner, 7);
            if (topArg) {
              const centerArg = getBracedArg(inner, topArg.nextPos);
              if (centerArg && !b1.arg.includes("|") && !topArg.arg.includes("|")) {
                result += `\\underset{\\begin{subarray}{c}|\\\\[-1pt]${b1.arg}\\end{subarray}}{\\overset{\\begin{subarray}{c}${topArg.arg}\\\\[-1pt]|\\end{subarray}}{${centerArg.arg}}}`;
                i = b2.nextPos;
                continue;
              }
            }
          }
        }
      }
    } else if (latex.startsWith("\\overset", i)) {
      const b1 = getBracedArg(latex, i + 7);
      if (b1) {
        const b2 = getBracedArg(latex, b1.nextPos);
        if (b2) {
          const inner = b2.arg.trim();
          if (inner.startsWith("\\underset")) {
            const botArg = getBracedArg(inner, 8);
            if (botArg) {
              const centerArg = getBracedArg(inner, botArg.nextPos);
              if (centerArg && !botArg.arg.includes("|") && !b1.arg.includes("|")) {
                result += `\\underset{\\begin{subarray}{c}|\\\\[-1pt]${botArg.arg}\\end{subarray}}{\\overset{\\begin{subarray}{c}${b1.arg}\\\\[-1pt]|\\end{subarray}}{${centerArg.arg}}}`;
                i = b2.nextPos;
                continue;
              }
            }
          }
        }
      }
    }
    result += latex[i];
    i++;
  }
  return result;
}

/**
 * LaTeX that went through JSON without its backslashes escaped: "\rho" was
 * stored as a carriage return + "ho", "\frac" as a form feed + "rac",
 * "\times"/"\theta"/"\text" as a tab + …, "\beta"/"\bar" as a backspace,
 * "\vec" as a vertical tab. Seen in real questions ("density $\rho$" showed
 * as "ho"). Put the backslash back — only where the control character is
 * followed by a LaTeX command name, so real line breaks and tabs are untouched.
 */
const MANGLED_COMMANDS: Record<string, { letter: string; rest: string[] }> = {
  "\r": { letter: "r", rest: ["ho", "ightarrow", "ightleftharpoons", "ightharpoonup", "ight", "angle", "brace", "ceil", "floor", "m", "vert"] },
  "\t": { letter: "t", rest: ["imes", "heta", "extbf", "extit", "extrm", "ext", "anh", "an", "au", "o", "op", "ilde", "riangle", "frac", "herefore", "extdegree"] },
  "\f": { letter: "f", rest: ["rac", "orall", "lat"] },
  "\b": { letter: "b", rest: ["eta", "ar", "f", "egin", "ullet", "ot", "oxed", "inom", "ecause", "igg", "ig", "old", "oldsymbol"] },
  "\v": { letter: "v", rest: ["ec", "arepsilon", "arphi", "artheta", "arpi", "ee", "ert", "dots"] },
};
const MANGLED_RE = new RegExp(
  `([\\r\\t\\f\\b\\v])(?=(?:${Array.from(new Set(Object.values(MANGLED_COMMANDS).flatMap((c) => c.rest)))
    .sort((a, b) => b.length - a.length)
    .join("|")})(?![a-zA-Z]))`,
  "g"
);

export function repairLatexControlChars(input: string): string {
  if (!input || !/[\r\t\f\b\v]/.test(input)) return input;
  return input.replace(MANGLED_RE, (ch: string, _c: string, offset: number, whole: string) => {
    const spec = MANGLED_COMMANDS[ch];
    if (!spec) return ch;
    const after = whole.slice(offset + 1);
    const hit = spec.rest.find((r) => after.startsWith(r) && !/[a-zA-Z]/.test(after.charAt(r.length)));
    return hit ? `\\${spec.letter}` : ch;
  });
}

/**
 * Cleans OCR artifacts, repeated Devanagari vowel duplications, and corrupt characters
 */
export function cleanOcrArtifacts(input: string): string {
  if (!input) return "";
  let text = input;

  // 1. Remove duplicate 'है' / 'हैं' suffixes from OCR line endings
  text = text.replace(/है\s*।\s*है/g, "है।");
  text = text.replace(/है\s*\?\s*है/g, "है?");
  text = text.replace(/है\s*:\s*है/g, "है:");
  text = text.replace(/है\s*,\s*है/g, "है,");
  text = text.replace(/हैं\s*।\s*हैं/g, "हैं।");
  text = text.replace(/हैं\s*\?\s*हैं/g, "हैं?");
  text = text.replace(/हैं\s*:\s*हैं/g, "हैं:");
  text = text.replace(/हैं\s*,\s*हैं/g, "हैं,");

  // 2. Fix specific known OCR hallucinated syllable splits
  text = text.replace(/दूरी\s+दू(?!\w)/g, "दूरी");
  text = text.replace(/दुरी\s+दु(?!\w)/g, "दूरी");
  text = text.replace(/घूम\s+घू\s*ता/g, "घूमता");
  text = text.replace(/घू\s*मेगी/g, "घूमेगी");
  text = text.replace(/घुमा\s+घु\s*या/g, "घुमाया");
  text = text.replace(/चित्रानुसा\s+नु\s*र/g, "चित्रानुसार");
  text = text.replace(/अनुसा\s+नु\s*र/g, "अनुसार");
  text = text.replace(/सुमे\s+सु\s*मेलित/g, "सुमेलित");
  text = text.replace(/सुस्\s+सु\s*पष्ट/g, "सुस्पष्ट");
  text = text.replace(/युक्त\s+यु(?!\w)/g, "युक्त");
  text = text.replace(/गुणां\s+गु\s*णां\s*क/g, "गुणांक");
  text = text.replace(/गुणां\s+गु\s*क/g, "गुणांक");
  text = text.replace(/गु\s*णां\s*क/g, "गुणांक");
  text = text.replace(/तीन\s+गुना\s+गु(?!\w)/g, "तीन गुना");
  text = text.replace(/दोगुना\s+गु(?!\w)/g, "दोगुना");
  text = text.replace(/चार\s+गुना\s+गु(?!\w)/g, "चार गुना");
  text = text.replace(/शुद्ध\s+शु(?!\w)/g, "शुद्ध");
  text = text.replace(/विद्युत\s+द्यु(?!\w)/g, "विद्युत");
  text = text.replace(/वैद्युत\s+द्यु(?!\w)/g, "वैद्युत");
  text = text.replace(/चुम्बकीय\s+चु(?!\w)/g, "चुम्बकीय");
  text = text.replace(/चुम्बक\s+चु(?!\w)/g, "चुम्बक");
  text = text.replace(/चुम्\s+चु\s*बक/g, "चुम्बक");
  text = text.replace(/चुम्\s+चु\s*बकीय/g, "चुम्बकीय");
  text = text.replace(/न्यूट्रॉन\s+न्यू(?!\w)/g, "न्यूट्रॉन");
  text = text.replace(/न्यूट्रॉ\s+यू\s*न/g, "न्यूट्रॉन");
  text = text.replace(/न्यूक्लि\s+यू\s*ओटाइड/g, "न्यूक्लियोटाइड");
  text = text.replace(/न्यूक्लि\s+यू\s*ओसाईड/g, "न्यूक्लियोसाइड");
  text = text.replace(/यूके\s+यू\s*केरियोटिक/g, "यूकैरियोटिक");
  text = text.replace(/ऐंटी\s+ऐं\s*बायोटिक/g, "ऐंटीबायोटिक");
  text = text.replace(/पीडि़\s*त/g, "पीड़ित");
  text = text.replace(/पढि़\s*ए/g, "पढ़िए");
  text = text.replace(/पढि़\s*ये/g, "पढ़िए");
  text = text.replace(/चुनि\s*ए/g, "चुनिए");
  text = text.replace(/चुनि\s*ये/g, "चुनिए");
  text = text.replace(/चुनिचुनिए/g, "चुनिए");
  text = text.replace(/चुने\s+नें/g, "चुनें");
  text = text.replace(/लघुबी\s+घु\s*जाणु/g, "लघुबीजाणु");
  text = text.replace(/द्विगुणि\s+गु\s*त/g, "द्विगुणित");
  text = text.replace(/अंगुलि\s+गु(?!\w)/g, "अंगुलि");
  text = text.replace(/अनुपा\s+नु\s*त/g, "अनुपात");
  text = text.replace(/अनुम\s+नु\s*ति/g, "अनुमति");
  text = text.replace(/पुन\s+पु\s*:/g, "पुन:");
  text = text.replace(/पूँछ\s+पूँ(?!\w)/g, "पूँछ");
  text = text.replace(/शुतु\s+शु\s*र\s+तु\s*मुर्ग\s+मु/g, "शुतुरमुर्ग");
  text = text.replace(/गुरू\s+गु\s*त्वाकर्षण/g, "गुरुत्वाकर्षण");
  text = text.replace(/गुरु\s+गु\s*त्वाकर्षण/g, "गुरुत्वाकर्षण");
  text = text.replace(/भूवै\s+भू\s*ज्ञानिक/g, "भूवैज्ञानिक");
  text = text.replace(/ज्वालामुखी\s+मु\s*य/g, "ज्वालामुखीय");
  text = text.replace(/वायुमं\s+यु\s*मं\s*डल/g, "वायुमंडल");
  text = text.replace(/शून्\s+शू\s*य/g, "शून्य");
  text = text.replace(/वृत्ता\s+वृ\s*कार/g, "वृत्ताकार");
  text = text.replace(/वृत्ती\s+वृ\s*य/g, "वृत्तीय");
  text = text.replace(/वृद्धिवृ(?!\w)/g, "वृद्धि");
  text = text.replace(/दृष्टिवृ(?!\w)/g, "दृष्टि");
  text = text.replace(/मूल\s+मू\s*भूत/g, "मूलभूत");
  text = text.replace(/मूल\s+मू(?!\w)/g, "मूल");
  text = text.replace(/पूंज\s+पूं(?!\w)/g, "पुंज");
  text = text.replace(/स्पंज\s+पं(?!\w)/g, "स्पंज");
  text = text.replace(/झिल्लीयुक्त\s+यु(?!\w)/g, "झिल्लीयुक्त");

  // 3. OCR character encoding errors
  text = text.replace(/सं'ysषण/g, "संश्लेषण");
  text = text.replace(/'ysष्मा/g, "श्लेष्मा");
  text = text.replace(/'ysषण/g, "श्लेषण");
  text = text.replace(/'okन/g, "श्वान");
  text = text.replace(/वायवीय\s+'oसन/g, "वायवीय श्वसन");
  text = text.replace(/अंत:'oसन/g, "अंत:श्वसन");
  text = text.replace(/नि:\s*'oसन/g, "नि:श्वसन");
  text = text.replace(/'oसन/g, "श्वसन");
  text = text.replace(/ik'oZ/g, "पार्श्व");

  // 4. Clean stray asterisks and OCR artifact marks
  text = text.replace(/(^|\n|\r)\s*\*\s+/g, "$1");
  text = text.replace(/\s+\*\s*$/g, "");
  text = text.replace(/(\s)\*(\s)/g, "$1$2");
  text = text.replace(/\\\*/g, "*");
  text = text.replace(/^\s*\*\*([\s\S]+?)\*\*\s*$/, "$1");

  return text;
}

/**
 * Sanitizes LaTeX formulas, tables, vector notations, environments, and OCR artifacts
 */
/**
 * Questions saved before the JSON fix lost the backslash completely
 * ("\text{C}_6" → tab → "ext{C}_6", shown as "extC_6"). Inside $…$ math
 * only, put the command back for the common cases.
 */
const LOST_BACKSLASH: [RegExp, string][] = [
  [/(^|[^\\a-zA-Z])(extbf|extit|extrm|ext)\{/g, "$1\\t$2{"],
  [/(^|[^\\a-zA-Z])rac\{/g, "$1\\frac{"],
  [/(^|[^\\a-zA-Z])imes(?![a-zA-Z])/g, "$1\\times"],
  [/(^|[^\\a-zA-Z])heta(?![a-zA-Z])/g, "$1\\theta"],
  [/(^|[^\\a-zA-Z])ightarrow(?![a-zA-Z])/g, "$1\\rightarrow"],
];
export function repairLostLatexBackslashes(input: string): string {
  if (!input || !/(ext|rac|imes|heta|ightarrow)/.test(input)) return input;
  const fix = (math: string) => LOST_BACKSLASH.reduce((m, [re, to]) => m.replace(re, to), math);
  return input.replace(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g, (m) => {
    // A "t" before "ext{" means the word was "text{" with its backslash dropped.
    const inner = m.replace(/(^|[^\\a-zA-Z])t(ext\{)/g, "$1$2");
    return fix(inner);
  });
}

/**
 * Isolates Devanagari (Hindi) text from LaTeX math delimiters ($...$ / $$...$$).
 * - If a math block contains ONLY Devanagari/punctuation with no real math commands,
 *   the $ delimiters are stripped completely.
 * - If a math block mixes math + Devanagari words, Devanagari runs are split outside
 *   $...$ so KaTeX renders only the math and Noto Sans Devanagari renders the Hindi.
 */
export function isolateDevanagariFromMath(input: string): string {
  if (!input || !/[\u0900-\u097F]/.test(input)) return input;
  const DEVANAGARI_RUN = /([\u0900-\u097F][\u0900-\u097F\s।,.;:?!\-–—()]*[\u0900-\u097F।?!]|[\u0900-\u097F])/g;
  const HAS_REAL_MATH = /(\\[a-zA-Z]+|[\^_{}=+\-*/<>]|[0-9]|\b[a-zA-Z]\b)/;

  return input.replace(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g, (whole) => {
    if (!/[\u0900-\u097F]/.test(whole)) return whole;
    const isDisplay = whole.startsWith("$$");
    const delim = isDisplay ? "$$" : "$";
    const inner = whole.slice(delim.length, whole.length - delim.length).trim();

    // Remove \text{...} wrapper around pure Devanagari if present inside math
    const unwrapped = inner.replace(/\\text(?:bf|rm)?\{([^{}]*[\u0900-\u097F][^{}]*)\}/g, "$1");

    // If there is no real math at all, strip math delimiters completely
    if (!HAS_REAL_MATH.test(unwrapped.replace(/[\u0900-\u097F।,.;:?!\-–—()]/g, ""))) {
      return unwrapped;
    }

    // Split mixed math + Devanagari into clean segments
    const parts = unwrapped.split(DEVANAGARI_RUN).filter((p) => p !== "");
    return parts
      .map((part) => {
        if (/[\u0900-\u097F]/.test(part)) {
          return ` ${part.trim()} `;
        }
        const trimmed = part.trim();
        if (!trimmed) return "";
        return `${delim}${trimmed}${delim}`;
      })
      .join("")
      .replace(/\s{2,}/g, " ");
  });
}

/**
 * Strips AI chain-of-thought / self-correction leakage from generated solutions.
 */
export function sanitizeSolutionText(input: string): string {
  if (!input) return "";
  let text = input;

  // Remove common LLM internal reasoning / self-correction sentences or lines
  const cotLinePatterns = [
    /^(?:Wait|Hold on|Let's recheck|Let me recheck|Let's recalculate|Let me recalculate|Checking the calculation|Re-evaluating the options|Actually,|Hmm,|Oops,|Wait a second|Let's double check|Upon re-checking|Looking at the options again)[^\n]*(?:\n|$)/gim,
    /\b(?:Wait,?\s+(?:let me|let's|checking|I need to|we should|that's not|no,|actually)[^.\n]*\.)/gi,
    /\b(?:Let's recheck|Let me recheck|Re-evaluating the options|Checking the calculation again)[^.\n]*\./gi,
  ];
  for (const re of cotLinePatterns) {
    text = text.replace(re, "");
  }

  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export function sanitizeLatexFormulas(input: string): string {
  if (!input) return "";
  let text = isolateDevanagariFromMath(cleanOcrArtifacts(input));

  // 1. Fix single backslash line breaks in array/matrix/tabular/aligned/cases environments
  text = text.replace(
    /\\begin\{(array|matrix|pmatrix|bmatrix|vmatrix|tabular|aligned|cases)\}([\s\S]*?)\\end\{\1\}/g,
    (match, env, inner) => {
      let cleanedInner = inner;
      // Fix single slash before \hline e.g. " \ \hline" -> " \\ \hline "
      cleanedInner = cleanedInner.replace(/(?<!\\)\\\s*\\hline/g, "\\\\ \\hline");
      // Fix missing \\ before \hline if line ends without \\
      cleanedInner = cleanedInner.replace(/([^\\])\s*\\hline/g, "$1 \\\\ \\hline");
      // Clean excessive backslashes
      cleanedInner = cleanedInner.replace(/\\\\{3,}/g, "\\\\");
      return `\\begin{${env}}${cleanedInner}\\end{${env}}`;
    }
  );

  // 2. Wrap bare \begin{array}...\end{array} or \begin{matrix} in $$ if not already inside $$ or $
  text = text.replace(
    /(?<!\$)(?:\\begin\{(array|matrix|pmatrix|bmatrix|vmatrix|tabular|aligned|cases)\}[\s\S]*?\\end\{\1\})(?!\$)/g,
    (match) => {
      return `\n$$\n${match}\n$$\n`;
    }
  );

  // 3. Fix OCR blackboard bold misinterpretation for vectors:
  // e.g. \mathbb{A}, \mathbb{B}, \mathbb{a}, \mathbb{b} -> \vec{A}, \vec{B}, \vec{a}, \vec{b}
  text = text.replace(/\\mathbb\{([A-Za-z])\}/g, "\\vec{$1}");

  // 4. Fix OCR underline misinterpretation for vectors:
  // e.g. \underline{a}, \underline{b}, \underline{v} -> \vec{a}, \vec{b}, \vec{v}
  text = text.replace(/\\underline\{([A-Za-z])\}/g, "\\vec{$1}");
  text = text.replace(/\\underline\{\s*([A-Za-z])\s*([\+\-])\s*([A-Za-z])\s*\}/g, "\\vec{$1} $2 \\vec{$3}");

  // 5. Convert raw match-the-following LaTeX arrows ONLY outside math delimiters:
  // e.g. (A)\rightarrow Q, (B)\rightarrow P -> (A) → Q, (B) → P
  // Inside $...$ / $$...$$ / \(...\) / \[...\], keep \rightarrow and \to intact for KaTeX!
  text = text.replace(
    /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))|(\\rightarrow(?![a-zA-Z])|\\leftarrow(?![a-zA-Z])|\\Rightarrow(?![a-zA-Z])|\\Leftarrow(?![a-zA-Z])|\\leftrightarrow(?![a-zA-Z])|\\to(?![a-zA-Z]))/g,
    (whole, mathBlock, arrowCmd) => {
      if (mathBlock) return mathBlock;
      switch (arrowCmd) {
        case "\\rightarrow":
        case "\\to":
          return " → ";
        case "\\leftarrow":
          return " ← ";
        case "\\Rightarrow":
          return " ⇒ ";
        case "\\Leftarrow":
          return " ⇐ ";
        case "\\leftrightarrow":
          return " ↔ ";
        default:
          return whole;
      }
    }
  );

  // 6. Automatically wrap unwrapped math equations like |a + b| = \sqrt{2}|a - b| into $...$
  text = text.replace(
    /(?<!\$)(?:\|\s*\\vec\{[A-Za-z]\}\s*[\+\-]\s*\\vec\{[A-Za-z]\}\s*\|\s*=\s*[^,\n\$\.]+?)(?=\s*(?:where|then|तो|\,|$|\n))/gi,
    (match) => `$${match.trim()}$`
  );

  return text;
}

/** `sanitized` must already have been through sanitizeLatexFormulas (renderFormulaContent does it once). */
function parseSegments(sanitized: string): Segment[] {
  const segments: Segment[] = [];
  // image | $$block$$ | \[block\] | $inline$ | \(inline\) | **bold** | *italic* | ### heading
  const regex = /!\[(.*?)\]\((.+?)\)|\$\$(.+?)\$\$|\\\[([\s\S]+?)\\\]|\$(.+?)\$|\\\(([\s\S]+?)\\\)|\*\*(.+?)\*\*|(?<![\w*])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?![\w*])|(?:^|\n)(#{1,4})[ \t]+([^\n]+)/gs;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(sanitized)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", content: sanitized.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined && match[1] !== undefined) {
      segments.push({ type: "image", content: match[2], width: match[1] });
    } else if (match[3] !== undefined || match[4] !== undefined) {
      segments.push({ type: "block", content: (match[3] ?? match[4])! });
    } else if (match[5] !== undefined || match[6] !== undefined) {
      segments.push({ type: "inline", content: (match[5] ?? match[6])! });
    } else if (match[7] !== undefined) {
      segments.push({ type: "bold", content: match[7] });
    } else if (match[8] !== undefined) {
      segments.push({ type: "italic", content: match[8] });
    } else if (match[9] !== undefined && match[10] !== undefined) {
      segments.push({ type: "heading", content: match[10].trim(), level: match[9].length });
      if (sanitized[regex.lastIndex] === "\n") {
        regex.lastIndex++;
      }
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < sanitized.length) {
    segments.push({ type: "text", content: sanitized.slice(lastIndex) });
  }
  return segments;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeHtmlAllowSubSup(s: string): string {
  return escapeHtml(s).replace(/&lt;(\/?(?:sub|sup))&gt;/gi, (_m, tag: string) => `<${tag.toLowerCase()}>`);
}

const CHEM_ATOM_RE = /(?:He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca|Sc|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Zr|Nb|Mo|Tc|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Xe|Cs|Ba|La|Ce|Hf|Ta|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|Po|At|Rn|Fr|Ra|Ac|Th|Pa|Np|Pu|[BCFHIKNOPSVWYUD])/;
const CHEM_TOKEN_RE = /(^|[^A-Za-z0-9_\\])((?:\[[^\]]+\]|(?:\([A-Za-z0-9]+\)|(?:He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca|Sc|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Zr|Nb|Mo|Tc|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Xe|Cs|Ba|La|Ce|Hf|Ta|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|Po|At|Rn|Fr|Ra|Ac|Th|Pa|Np|Pu|[BCFHIKNOPSVWYUD])\d*)+)\d*(?:\^\{?\d*[+-]\}?|\+(?![A-Za-z0-9_(])|(?<=\])\d+[+-])?)(?![A-Za-z0-9_])/g;

function countChemAtoms(core: string): number {
  const matches = core.match(new RegExp(CHEM_ATOM_RE.source, "g"));
  return matches ? matches.length : 0;
}

/**
 * Formats plain-text chemical formulas, ions, and scientific powers of 10
 * into semantic <sub> and <sup> tags without touching LaTeX math, URLs,
 * question codes, or existing <sub>/<sup> tags.
 */
export function formatChemicalAndScientificText(input: string): string {
  if (!input) return input;
  // Skip URLs and existing <sub>...</sub> / <sup>...</sup> spans
  const protectedRe = /(https?:\/\/\S+|<\/?(?:sub|sup)>[\s\S]*?<\/(?:sub|sup)>|<\/?(?:sub|sup)>)/gi;
  return input
    .split(protectedRe)
    .map((chunk, idx) => {
      if (idx % 2 === 1) return chunk;
      // 1. Scientific notation powers of 10: 10^-3, 10^{-3}, 10^(-3) -> 10<sup>-3</sup>
      let out = chunk.replace(/\b10\^(?:\{(-?\d+)\}|\((-?\d+)\)|(-?\d+))/g, (_m, a, b, c) => {
        const exp = a ?? b ?? c ?? "";
        return `10<sup>${exp}</sup>`;
      });
      // 2. Chemical formulas and ions
      out = out.replace(CHEM_TOKEN_RE, (full, prefix: string, token: string) => {
        if (/^(?:[A-Z]\d{4,}|Q\d+)$/.test(token)) return full;
        if (!/[\d^+]/.test(token)) return full;
        // Separate trailing charge if present
        let core = token;
        let charge = "";
        const caretCharge = /\^\{?(\d*[+-])\}?$/.exec(core);
        if (caretCharge) {
          charge = caretCharge[1]!;
          core = core.slice(0, caretCharge.index);
        } else if (/\+$/.test(core)) {
          charge = "+";
          core = core.slice(0, -1);
        } else {
          const bracketCharge = /\](\d+[+-])$/.exec(core);
          if (bracketCharge) {
            charge = bracketCharge[1]!;
            core = core.slice(0, bracketCharge.index + 1);
          }
        }
        const atomCount = countChemAtoms(core);
        const isDiatomicOrTriatomic = /^(?:H|N|O|F|Cl|Br|I)2$|^O3$/.test(core);
        const hasDigit = /\d/.test(core);
        const valid =
          (atomCount >= 2 && (hasDigit || charge.length > 0)) ||
          isDiatomicOrTriatomic ||
          (atomCount === 1 && caretCharge !== null);
        if (!valid) return full;

        const formattedCore = core.replace(/([A-Za-z)\]])(\d+)/g, "$1<sub>$2</sub>");
        const formattedCharge = charge ? `<sup>${charge}</sup>` : "";
        return `${prefix}${formattedCore}${formattedCharge}`;
      });
      return out;
    })
    .join("");
}

/**
 * Renders any residual inline LaTeX expressions inside plain text chunks
 */
function renderResidualLatexInText(raw: string, bulleted = false): string {
  // Markdown-style list lines in solutions ("- (i) ..." or "* ...") → a real bullet (once, on the whole text).
  const text = formatChemicalAndScientificText(
    bulleted ? raw : raw.replace(/(^|\n)[ \t]*(?:-|\*|•)[ \t]+(?=\S)/g, "$1• ")
  );
  // Text-mode commands outside $…$ ("\textbf{Statement-A :} …") are plain
  // formatting, not maths: make them HTML first (the maths scanner below cut
  // them apart at "-" and showed a red KaTeX error).
  const TEXT_CMD = /\\(textbf|textit|emph)\{([^{}]*)\}/g;
  if (/\\(textbf|textit|emph)\{[^{}]*\}/.test(text)) {
    let out = "";
    let last = 0;
    for (const m of text.matchAll(TEXT_CMD)) {
      out += renderResidualLatexInText(text.slice(last, m.index), true);
      const inner = renderResidualLatexInText(m[2] ?? "", true);
      out += m[1] === "textbf" ? `<strong>${inner}</strong>` : `<em>${inner}</em>`;
      last = (m.index ?? 0) + m[0].length;
    }
    return out + renderResidualLatexInText(text.slice(last), true);
  }
  // Check if text has any LaTeX commands like \frac, \sqrt, \hat, \vec, \cos, \sin, \tan, etc.
  if (!/\\[a-zA-Z]+|\^\{?[0-9a-zA-Z\+\-]+\}?|_\{?[0-9a-zA-Z\+\-]+\}?/.test(text)) {
    return escapeHtmlAllowSubSup(text).replace(/\n/g, "<br/>");
  }

  // Regex to identify inline math chunks without swallowing surrounding prose words.
  // A "run" starts at a clearly-mathematical atom and extends across operators or
  // further math atoms, so undelimited formulas like "K=[A]^{3/2} [B]^{-1} [C]^{1/2}",
  // "(x+1)^{2}" and "[Fe(CN)_{6}]^{4-}" render — while a bare "(A)" or "[A]" in prose
  // (no power/subscript) is NOT treated as math and stays as text.
  const braced = "\\{[^{}]*(?:\\{[^{}]*\\}[^{}]*)*\\}"; // {..}, one nesting level
  const supsub = "(?:[\\^_](?:" + braced + "|[A-Za-z0-9+\\-]))"; // ^{..}/_{..} or ^x/_x
  const cmd = "\\\\[a-zA-Z]+(?:" + braced + ")*" + supsub + "*"; // \frac{a}{b}, \vec{a}, \alpha
  const bracketBase = "[A-Za-z0-9]*(?:\\[[^\\[\\]]*\\]|\\([^()]*\\))"; // K[A], (x+1), [Fe(CN)_6]
  // "strong" = unmistakably math: a command, OR a bracket base carrying a power, OR a word with a power.
  const strong = "(?:" + cmd + "|" + bracketBase + supsub + "+|[A-Za-z0-9]+" + supsub + "+)";
  // After an operator, the next piece may be a plain number/variable (e.g. "+2as", "=y").
  const tailAtom = "(?:" + strong + "|[0-9][A-Za-z0-9]*|[A-Za-z])";
  const run =
    "(?:[A-Za-z0-9]+\\s*=\\s*)?" + // optional "K=", "Rate =" lead-in
    strong +
    "(?:(?:\\s*[=+\\-*/]\\s*" + tailAtom + ")|(?:\\s*" + strong + "))*";
  const mathPattern = new RegExp(run, "g");

  let result = "";
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = mathPattern.exec(text)) !== null) {
    if (m.index > lastIdx) {
      result += escapeHtmlAllowSubSup(text.slice(lastIdx, m.index)).replace(/\n/g, "<br/>");
    }
    const mathCandidate = m[0].trim();
    if (/\\[a-zA-Z]+|\^|_/.test(mathCandidate)) {
      try {
        result += katex.renderToString(enhanceChemicalBonds(mathCandidate), { throwOnError: false, displayMode: false });
      } catch {
        result += escapeHtmlAllowSubSup(mathCandidate);
      }
    } else {
      result += escapeHtmlAllowSubSup(mathCandidate);
    }
    lastIdx = mathPattern.lastIndex;
  }
  if (lastIdx < text.length) {
    result += escapeHtmlAllowSubSup(text.slice(lastIdx)).replace(/\n/g, "<br/>");
  }

  return result;
}

/** Splits on a separator that isn't escaped with a backslash (a literal "\&" stays in the cell). */
function splitUnescaped(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\" && i + 1 < s.length) {
      cur += ch + s[i + 1];
      i++;
      continue;
    }
    if (ch === sep) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** One table cell: plain words stay HTML text (so they wrap), anything mathematical goes through KaTeX. */
function renderTableCell(raw: string): { html: string; header: boolean } {
  const c = raw.trim();
  if (!c) return { html: "", header: false };
  const wrapped = /^\\text(bf|it|rm|sf|normal)?\s*\{([^{}]*)\}$/.exec(c);
  if (wrapped) {
    const text = escapeHtml(wrapped[2]!);
    if (wrapped[1] === "bf") return { html: `<strong>${text}</strong>`, header: true };
    if (wrapped[1] === "it") return { html: `<em>${text}</em>`, header: false };
    return { html: text, header: false };
  }
  if (/\$|\\\(|\\\[|[\u0900-\u097F]/.test(c)) {
    const cleaned = c.replace(/\\text(?:bf|rm)?\{([^{}]*[\u0900-\u097F][^{}]*)\}/g, "$1");
    return { html: renderSegments(parseSegments(cleaned)), header: false };
  }
  if (!/[\\^_{}]/.test(c)) return { html: escapeHtml(c), header: false };
  try {
    return { html: katex.renderToString(c, { throwOnError: false, displayMode: false }), header: false };
  } catch {
    return { html: escapeHtml(c), header: false };
  }
}

/**
 * A LaTeX `array`/`tabular` used as a TABLE (match the column, data
 * tables) → a real HTML table: columns size to their content, text wraps,
 * and it never runs off a phone screen. KaTeX renders such an array as one
 * rigid block of math that can't wrap — the "very long boxes". A matrix
 * (no rules, no words) is left to KaTeX.
 */
export function latexTableToHtml(spec: string, body: string): string | null {
  const bordered = spec.includes("|") || /\\hline/.test(body);
  const wordy = /\\text/.test(body);
  if (!bordered && !wordy) return null;

  const aligns = spec.replace(/[|\s]/g, "").replace(/[pmb]\{[^}]*\}/g, "l").split("");
  const rows = body
    .split(/\\\\(?:\[[^\]]*\])?/)
    .map((r) => r.replace(/\\hline|\\cline\{[^}]*\}/g, "").trim())
    .filter((r) => r.replace(/&/g, "").trim().length > 0 || r.includes("&"))
    .map((r) => splitUnescaped(r, "&").map(renderTableCell))
    .filter((cells) => cells.some((c) => c.html));
  if (rows.length === 0) return null;

  const width = Math.max(...rows.map((r) => r.length));
  const border = bordered ? "border:1px solid #64748b;" : "";
  const htmlRows = rows.map((cells, ri) => {
    const isHeader = ri === 0 && cells.filter((c) => c.html).every((c) => c.header);
    const tag = isHeader ? "th" : "td";
    const tds = Array.from({ length: width }, (_, ci) => {
      const cell = cells[ci];
      const align = aligns[ci] === "c" ? "center" : aligns[ci] === "r" ? "right" : "left";
      return `<${tag} style="${border}padding:3px 8px;vertical-align:top;text-align:${isHeader ? "center" : align};">${cell?.html ?? ""}</${tag}>`;
    });
    return `<tr>${tds.join("")}</tr>`;
  });
  return `<div class="fx-table-wrap" style="max-width:100%;overflow-x:auto;margin:6px 0;"><table class="fx-table" style="border-collapse:collapse;width:auto;max-width:100%;${bordered ? "border:1px solid #64748b;" : ""}">${htmlRows.join("")}</table></div>`;
}

/**
 * Splits a line on "|" outside $…$ math (|x| inside a formula is not a column).
 * Leading / trailing pipes ("| a | b |") are ignored.
 */
function splitPipeRow(line: string): string[] | null {
  const cells: string[] = [];
  let cur = "";
  let inMath = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "\\" && i + 1 < line.length) {
      cur += ch + line[i + 1];
      i++;
      continue;
    }
    if (ch === "$") {
      if (line[i + 1] === "$") {
        cur += "$$";
        i++;
      } else {
        cur += ch;
      }
      inMath = !inMath;
      continue;
    }
    if (ch === "|" && !inMath) {
      cells.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur);
  if (cells.length && !cells[0]!.trim()) cells.shift();
  if (cells.length && !cells[cells.length - 1]!.trim()) cells.pop();
  return cells.length >= 2 ? cells.map((c) => c.trim()) : null;
}

const PIPE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const COLUMN_HEADER = /column|colum|list|स्तम्भ|स्तंभ|कॉलम|कालम|सूची/i;

/**
 * Match-the-column (and other) tables written as lines of "a | b" — the way
 * AI-generated and extracted questions often arrive, with or without a
 * markdown "---|---" divider — become a real bordered table instead of
 * showing the pipes as text. Needs at least two rows with the same number
 * of columns; returns the text with each table swapped for a token.
 */
function pipeTablesToTokens(text: string, tables: string[]): string {
  if (!text.includes("|")) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const block: { cells: string[] | null; divider: boolean }[] = [];
    let width = 0;
    let j = i;
    while (j < lines.length && !lines[j]!.includes("$$")) {
      const divider = PIPE_DIVIDER.test(lines[j]!);
      const cells = divider ? null : splitPipeRow(lines[j]!);
      if (!divider && !cells) break;
      if (cells) {
        if (width && cells.length !== width) break;
        width = cells.length;
      }
      block.push({ cells, divider });
      j++;
    }
    const rows = block.filter((r) => r.cells).map((r) => r.cells!);
    if (rows.length < 2) {
      out.push(lines[i]!);
      i++;
      continue;
    }
    const headerByDivider = block.length > 1 && block[1]!.divider;
    const header = headerByDivider || rows[0]!.some((c) => COLUMN_HEADER.test(c));
    const cell = (c: string) => renderSegments(parseSegments(c));
    const border = "border:1px solid #64748b;padding:3px 8px;vertical-align:top;";
    const htmlRows = rows.map((r, ri) => {
      const tag = header && ri === 0 ? "th" : "td";
      return `<tr>${r.map((c) => `<${tag} style="${border}text-align:${tag === "th" ? "center" : "left"};">${cell(c)}</${tag}>`).join("")}</tr>`;
    });
    tables.push(
      `<div class="fx-table-wrap" style="max-width:100%;overflow-x:auto;margin:6px 0;"><table class="fx-table" style="border-collapse:collapse;width:auto;max-width:100%;border:1px solid #64748b;">${htmlRows.join("")}</table></div>`
    );
    out.push(TABLE_TOKEN(tables.length - 1));
    i = j;
  }
  return out.join("\n");
}

const TABLE_RE = /\$\$\s*\\begin\{(array|tabular)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}([\s\S]*?)\\end\{\1\}\s*\$\$|\$\s*\\begin\{(array|tabular)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}([\s\S]*?)\\end\{\4\}\s*\$/g;
const TABLE_TOKEN = (i: number) => `\u0000FXTABLE${i}\u0000`;

/**
 * True when the rendered HTML still shows raw LaTeX in its VISIBLE text —
 * an unrendered `^{`, `_{`, or a `\command` that KaTeX could not turn into
 * output. KaTeX's hidden `<annotation>` (the original TeX) is ignored, so a
 * correctly rendered formula returns false. Used by the editor preview to show
 * an honest "Rendered" vs "Check formula" badge (Problem 1).
 */
export function hasUnrenderedLatex(renderedHtml: string): boolean {
  if (!renderedHtml) return false;
  const visible = renderedHtml
    .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, "")
    .replace(/<[^>]+>/g, "");
  return /\^\s*\{|_\s*\{|\\[a-zA-Z]+/.test(visible);
}

export function renderFormulaContent(input: string): string {
  if (!input) return "";
  const sanitized = sanitizeLatexFormulas(repairLostLatexBackslashes(repairLatexControlChars(input)));
  // Tables first, each replaced by a token the text renderer leaves alone.
  const tables: string[] = [];
  const withTokens = sanitized.replace(TABLE_RE, (whole, _e1, spec1, body1, _e2, spec2, body2) => {
    const html = latexTableToHtml(spec1 ?? spec2 ?? "", body1 ?? body2 ?? "");
    if (!html) return whole;
    tables.push(html);
    return TABLE_TOKEN(tables.length - 1);
  });
  const html = renderSegments(parseSegments(pipeTablesToTokens(withTokens, tables)));
  return tables.length ? html.replace(/\u0000FXTABLE(\d+)\u0000/g, (_, i) => tables[Number(i)] ?? "") : html;
}

function renderSegments(segments: Segment[]): string {
  return segments
    .map((seg) => {
      if (seg.type === "text") {
        // Check if there's any stray LaTeX array/matrix that slipped through
        if (/\\begin\{(array|matrix|pmatrix|cases)\}/.test(seg.content)) {
          try {
            return katex.renderToString(seg.content.trim(), {
              throwOnError: false,
              displayMode: true,
            });
          } catch {
            // Fallback
          }
        }
        return renderResidualLatexInText(seg.content);
      }
      if (seg.type === "heading") {
        const clean = seg.content.trim();
        let accentColor = "#2563eb"; // blue for concept
        if (/solution|हल/i.test(clean)) accentColor = "#10b981"; // emerald for solution
        else if (/option|विकल्प/i.test(clean)) accentColor = "#6366f1"; // indigo for option analysis
        else if (/takeaway|tip|महत्वपूर्ण/i.test(clean)) accentColor = "#f59e0b"; // amber for key takeaway
        else if (/formula|सूत्र/i.test(clean)) accentColor = "#8b5cf6"; // purple for formula

        return `<div class="solution-heading" style="display:flex;align-items:center;gap:8px;font-weight:700;font-size:0.925rem;margin-top:14px;margin-bottom:6px;color:#0f172a;"><span style="display:inline-block;width:4px;height:14px;border-radius:9999px;background-color:${accentColor};flex-shrink:0;"></span><span>${escapeHtml(clean)}</span></div>`;
      }
      if (seg.type === "bold") {
        return `<strong>${escapeHtmlAllowSubSup(formatChemicalAndScientificText(seg.content)).replace(/\n/g, "<br/>")}</strong>`;
      }
      if (seg.type === "italic") {
        return `<em>${escapeHtmlAllowSubSup(formatChemicalAndScientificText(seg.content))}</em>`;
      }
      if (seg.type === "image") {
        let widthStyle = "max-width: 100%; max-height: 280px; width: auto; height: auto;";
        const rawWidth = (seg.width || "").trim();
        if (/^\d+%?$/.test(rawWidth)) {
          const w = rawWidth.endsWith("%") ? rawWidth : `${rawWidth}%`;
          widthStyle = `width: ${w}; max-width: 100%; height: auto;`;
        } else if (/^\d+px$/.test(rawWidth)) {
          widthStyle = `width: ${rawWidth}; max-width: 100%; height: auto;`;
        }
        return `<img src="${escapeHtml(seg.content)}" style="${widthStyle} display: inline-block; vertical-align: middle; margin: 4px auto; border-radius: 6px; object-fit: contain;" alt="Diagram" />`;
      }
      try {
        const cleanFormula = enhanceChemicalBonds(seg.content.trim());
        return katex.renderToString(cleanFormula, {
          throwOnError: false,
          displayMode: seg.type === "block",
        });
      } catch {
        return escapeHtml(seg.content);
      }
    })
    .join("");
}

