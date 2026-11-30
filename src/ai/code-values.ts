import { assignedValue } from "../prompt/secrets.js";

/**
 * In source code an unquoted value is not a literal: a token limit read from another object holds no secret.
 * This reads one line (not a whole program) and, when in doubt, keeps the finding.
 */

const CODE_FILE = /\.(ts|tsx|js|mjs|cjs|py|go|java|cs|rb|php)$/i;
export const isCodeFile = (file: string): boolean => CODE_FILE.test(file);

/** An identifier or a member access. */
const REFERENCE = /[A-Za-z_]\w*(?:(?:\?\.|\.)[A-Za-z_]\w*)*/y;
/** What may follow a reference: the end, a call, an index, punctuation or an operator. */
const AFTER_REFERENCE = /^(?:$|\.$|[\s()[\]{};,<>]|!(?=[.;,)\]}\s]|$)|\?(?=[\s.[?]|$)|[|&:](?=[\s|&:]|$))/;
/** The start of a value the rule reports when it is assigned directly. */
const SECRET_LIKE = /^[A-Za-z0-9/+_=.-]{12,}/;
/** The name of an environment variable, as in `os.environ["DB_PASSWORD"]`. */
const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/;

interface Syntax {
  slash: boolean;
  hash: boolean;
}

function syntaxOf(file: string): Syntax {
  const extension = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  const hash = extension === "py" || extension === "rb";
  return { slash: !hash, hash: hash || extension === "php" };
}

const isLineComment = (text: string, i: number, syntax: Syntax) =>
  (syntax.slash && text.startsWith("//", i)) || (syntax.hash && text[i] === "#");

/** Index of the quote that closes the one at `open`, or -1. */
function closingQuote(text: string, open: number): number {
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === text[open]) return i;
  }
  return -1;
}

/** True when position `end` of a diff line is inside a string or a comment, as far as the line tells. */
function inStringOrComment(text: string, end: number, syntax: Syntax): boolean {
  // the first character is the diff marker; a leading "*" is the inside of a block comment
  if (syntax.slash && /^\s*\*/.test(text.slice(1))) return true;
  for (let i = 1; i < end; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") {
      const close = closingQuote(text, i);
      if (close === -1 || close >= end) return true;
      i = close;
    } else if (syntax.slash && text.startsWith("/*", i)) {
      const close = text.indexOf("*/", i + 2);
      if (close === -1 || close >= end) return true;
      i = close + 1;
    } else if (isLineComment(text, i, syntax)) {
      return true;
    }
  }
  return false;
}

/**
 * A secret-like literal in the rest of the expression that starts at `from`: concatenated, a fallback or a
 * default argument. The sole argument or index of a call naming a variable is not one.
 */
function literalInExpression(text: string, from: number, syntax: Syntax): string | null {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") {
      const close = closingQuote(text, i);
      const end = close === -1 ? text.length : close;
      const literal = text.slice(i + 1, end);
      const sole = /[([]\s*$/.test(text.slice(0, i)) && /^\s*[)\]]/.test(text.slice(end + 1));
      if (SECRET_LIKE.test(literal) && !(sole && VARIABLE_NAME.test(literal))) return literal;
      i = end;
    } else if (isLineComment(text, i, syntax)) {
      break;
    } else if (c === "(" || c === "[" || (c === "{" && depth > 0)) {
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (c === ";" || c === "," || c === "{")) {
      break;
    }
  }
  return null;
}

/**
 * The "secret assignment" decision for a line of a diff of `file`, called where the value starts. Not a finding:
 * an unquoted identifier, member access or call with no secret-like literal in its expression. A finding returns
 * the value that is reported: the literal, or the unquoted text that is not a reference.
 */
export function codeAssignment(file: string) {
  const syntax = syntaxOf(file);
  return (text: string, index: number, match: string): string | null => {
    const start = index + match.length;
    const assigned = text.slice(start);
    if (/^["'`]/.test(assigned)) return SECRET_LIKE.test(assigned.slice(1)) ? assignedValue(text, start) : null;
    // inside a string or a comment there are no references: the rule applies as it is
    if (inStringOrComment(text, start, syntax)) return SECRET_LIKE.test(assigned) ? assignedValue(text, start) : null;
    REFERENCE.lastIndex = start;
    const reference = REFERENCE.exec(text) !== null && AFTER_REFERENCE.test(text.slice(REFERENCE.lastIndex));
    if (!reference && SECRET_LIKE.test(assigned)) return assignedValue(text, start);
    return literalInExpression(text, start, syntax);
  };
}
