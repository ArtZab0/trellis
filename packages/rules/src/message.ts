import { Option } from "effect";
import type { RuleMessage } from "./types.js";

const oneLine = (text: string): string => text.trim().replace(/\s+/g, " ");

const FIX = /^Fix:/;

/**
 * Parses a rule's `message.md` (RULES-06). Paragraphs are separated by blank lines. The headline
 * is the first paragraph, collapsed to one line. The fix is the paragraph that starts with `Fix:`
 * (prefix stripped, collapsed to one line). The body is every other paragraph after the headline,
 * trimmed. `none` when there is no non-empty headline or no non-empty fix.
 */
export const parseMessage = (text: string): Option.Option<RuleMessage> => {
  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const fixIndex = paragraphs.findIndex((p) => FIX.test(p));
  const first = paragraphs[0];
  if (fixIndex <= 0 || first === undefined) return Option.none();
  const fix = oneLine((paragraphs[fixIndex] ?? "").replace(FIX, ""));
  const headline = oneLine(first);
  if (fix === "" || headline === "") return Option.none();
  const body = paragraphs
    .filter((_, i) => i !== 0 && i !== fixIndex)
    .join("\n\n")
    .trim();
  return Option.some({ headline, fix, body });
};

/**
 * The text a violation carries: `<headline> (<detail>) Fix: <fix>`. `detail` is the engine's own
 * short, deterministic note; when it is empty the parentheses are left out.
 */
export const renderMessage = (message: RuleMessage, detail: string): string => {
  const note = detail.trim();
  return `${message.headline}${note === "" ? "" : ` (${note})`} Fix: ${message.fix}`;
};
