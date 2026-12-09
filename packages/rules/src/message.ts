import { Result } from "effect";
import type { RuleMessage } from "./types.js";

const oneLine = (text: string): string => text.trim().replace(/\s+/g, " ");

/** `Fix:` at the start of a paragraph, optionally bold: `**Fix:**` or `**Fix**:`. */
const FIX = /^(?:\*\*)?Fix(?::\*\*|\*\*:|:)/;
/** Things that look like a Fix paragraph but do not parse as one: `- Fix:`, `> Fix:`, `Fix :`. */
const NEAR_MISS = /^(?:[-*>]\s*)*(?:\*\*)?Fix\s*(?:\*\*)?\s*:/i;
const HEADING = /^#{1,6}\s+/;

/** Why a `message.md` cannot be used; the loader adds the rule and the path. */
export interface MessageProblem {
  readonly problem: string;
}

const paragraphsOf = (text: string): ReadonlyArray<string> =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");

const bad = (problem: string): Result.Result<never, MessageProblem> => Result.fail({ problem });

const noFix = (paragraphs: ReadonlyArray<string>): Result.Result<never, MessageProblem> => {
  const near = paragraphs.find((p) => NEAR_MISS.test(p));
  return bad(
    near === undefined
      ? "it has no Fix: paragraph"
      : `it has no Fix: paragraph ("${oneLine(near).slice(0, 40)}" does not count; start the paragraph with Fix:)`,
  );
};

/**
 * Parses a rule's `message.md` (RULES-06). Paragraphs are separated by blank lines. The headline
 * is the first paragraph, with leading markdown heading markers (`#` to `######`) removed and
 * collapsed to one line. The fix is the single paragraph that starts with `Fix:` (or `**Fix:**`),
 * prefix stripped, collapsed to one line. The body is every other paragraph after the headline.
 * The failure says what is wrong: no headline, no fix, an empty fix or more than one fix.
 */
export const parseMessage = (text: string): Result.Result<RuleMessage, MessageProblem> => {
  const paragraphs = paragraphsOf(text);
  const fixes = paragraphs.flatMap((p, i) => (FIX.test(p) ? [i] : []));
  if (fixes.length > 1) return bad("it has more than one Fix: paragraph");
  const fixIndex = fixes[0];
  if (fixIndex === undefined) return noFix(paragraphs);
  if (fixIndex === 0) return bad("the headline is missing: the first paragraph is the Fix:");
  const fix = oneLine((paragraphs[fixIndex] ?? "").replace(FIX, ""));
  const headline = oneLine((paragraphs[0] ?? "").replace(HEADING, ""));
  if (headline === "") return bad("the headline is missing: the first paragraph is empty");
  if (fix === "") return bad("the Fix: paragraph is empty");
  const body = paragraphs
    .filter((_, i) => i !== 0 && i !== fixIndex)
    .join("\n\n")
    .trim();
  return Result.succeed({ headline, fix, body });
};

/**
 * The text a violation carries: `<headline> (<detail>) Fix: <fix>`. `detail` is the engine's own
 * short, deterministic note, collapsed to one line; when it is empty the parentheses are left out.
 */
export const renderMessage = (message: RuleMessage, detail: string): string => {
  const note = oneLine(detail);
  return `${message.headline}${note === "" ? "" : ` (${note})`} Fix: ${message.fix}`;
};
