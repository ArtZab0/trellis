import { Effect, Option } from "effect";
import { minimatch } from "minimatch";
import type { Violation } from "../types.js";
import type { Check } from "./trellis-config.js";

type MarkdownCheck = Extract<Check, { readonly check: "markdown" }>;

const slashes = (p: string): string => p.replace(/\\/g, "/");

/** `file` relative to `root`, both with `/` separators; none when `file` is not under `root`. */
const relativeTo = (root: string, file: string): Option.Option<string> => {
  const r = slashes(root);
  const base = r.endsWith("/") ? r : `${r}/`;
  const f = slashes(file);
  return f.startsWith(base) ? Option.some(f.slice(base.length)) : Option.none();
};

const hit = (globs: ReadonlyArray<string>, rel: string): boolean =>
  globs.some((g) => minimatch(rel, g.replace(/^(?:\.\/)+/, ""), { dot: true }));

/**
 * Findings of a `markdown` check for one markdown file of `bytes` UTF-8 bytes, at 1:1. A file
 * outside `root` fails with a message: its path cannot be matched against the globs.
 */
export const markdownFindings = (
  id: string,
  c: MarkdownCheck,
  root: string,
  file: string,
  bytes: number,
): Effect.Effect<ReadonlyArray<Violation>, string> => {
  const rel = relativeTo(root, file);
  if (Option.isNone(rel)) return Effect.fail(`${file} is not under the run root ${root}`);
  const at = (detail: string): ReadonlyArray<Violation> => [
    { rule: id, file, line: 1, col: 1, message: detail },
  ];
  if (!hit(c.allow, rel.value)) {
    return Effect.succeed(at(`${rel.value} is not in a path where markdown is allowed`));
  }
  if (hit(c.capped, rel.value) && bytes > c.max) {
    return Effect.succeed(
      at(`${rel.value} is ${String(bytes)} bytes, over the cap of ${String(c.max)}`),
    );
  }
  return Effect.succeed([]);
};
