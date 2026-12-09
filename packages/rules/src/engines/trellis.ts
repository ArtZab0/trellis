import { Effect, FileSystem, Result } from "effect";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";
import { analyze, type FileFacts } from "./trellis-analyze.js";
import { commentFindings } from "./trellis-comments.js";
import { type Check, parseConfig } from "./trellis-config.js";
import { markdownFindings } from "./trellis-markdown.js";

const ID = "trellis";

/** The files this engine measures; the same set as the other adapters. Others are skipped. */
const SUPPORTED = /\.(?:ts|tsx|mts|cts)$/;

const MARKDOWN = /\.(?:md|markdown)$/i;

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  parseConfig(text).pipe(Effect.asVoid);

const failure = (message: string) => new EngineError({ engine: ID, message });

const found = (rule: string, file: string, line: number, col: number): Violation => ({
  rule,
  file,
  line,
  col,
  message: "",
});

/** Findings of one rule in one file. */
const findings = (
  id: string,
  c: Exclude<Check, { readonly check: "markdown" }>,
  file: string,
  facts: FileFacts,
): ReadonlyArray<Violation> => {
  if (c.check === "comments" || c.check === "suppressions") {
    return commentFindings(facts.source, c).map((f) => ({
      ...found(id, file, f.line, f.col),
      message: f.suffix.replace(/^:\s*/, ""),
    }));
  }
  if (c.check === "file-lines") {
    return facts.fileLines > c.max ? [found(id, file, 1, 1)] : [];
  }
  return facts.measured
    .filter((m) => {
      if (c.check === "function-lines") return m.params !== undefined && m.lines > c.max;
      if (c.check === "params") return m.params !== undefined && m.params > c.max;
      return m.complexity > c.max;
    })
    .map((m) => found(id, file, m.line, m.col));
};

const configure = (
  rule: LoadedRule,
): Effect.Effect<{ readonly id: string; readonly check: Check }, EngineError> =>
  Effect.gen(function* () {
    if (rule.configText._tag === "None") {
      return yield* failure(`rule ${rule.pkg.id} has no config for the trellis engine`);
    }
    const parsed = yield* parseConfig(rule.configText.value).pipe(
      Effect.mapError((e) => failure(`rule ${rule.pkg.id}: config ${e.message}`)),
    );
    return { id: rule.pkg.id, check: parsed };
  });

/**
 * The `trellis` engine (ADR-0018), size/complexity/params checks. Each file is read through the
 * FileSystem service and parsed once with the TypeScript compiler API, however many rules run.
 *
 * - `file-lines`: physical lines (newline characters, plus one for a last line without a
 *   trailing newline). Reported at 1:1.
 * - `function-lines`: first to last line of each function, method, accessor, constructor or
 *   arrow function that has a body. Only implementations are checked: bodyless overload
 *   signatures and abstract methods are not. Every check reports a function where ESLint's
 *   `complexity` does: the `=>` token of an arrow, else the start of the node.
 * - A file with a syntax error is an EngineError naming the file and the first diagnostic.
 * - `suppressions`: each comment holding `eslint-disable*`, `@ts-ignore`, `@ts-expect-error`,
 *   `@ts-nocheck`, `biome-ignore`, `oxlint-disable` or `trellis-ignore` (not `eslint-enable`),
 *   reported at the comment's start. `allow` lists marker names to exempt.
 * - `comments`: every comment is a finding, at its start, except `WHY:` line or block
 *   comments that cite an ADR (`ADR-NNNN` or `docs/adr/`), JSDoc attached to an exported
 *   declaration, a member of an exported class/interface/enum/namespace, or a property of an
 *   exported object type, license headers (before any code, with `SPDX-License-Identifier` or
 *   `Copyright`), triple-slash directives, shebangs, comments with a suppression marker (the
 *   `suppressions` check owns them) and comments starting with a prefix in `allow`.
 * - `complexity`: cyclomatic complexity as ESLint's classic `complexity` rule counts it.
 * - `params`: parameters per function-like node; a `this` parameter does not count.
 * - `markdown`: reads only `.md` files (never parsed as TypeScript), by UTF-8 byte length. A file
 *   matching no `allow` glob is a stray; one matching a `capped` glob and over `max` bytes is too
 *   big. Globs match the path relative to the run root. Both are reported at 1:1.
 */
export const trellisEngine: Effect.Effect<Engine, never, FileSystem.FileSystem> = Effect.gen(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    return {
      id: ID,
      fixtureRoot: "fixtures",
      decodeConfig,
      run: (rules, files, ctx) =>
        Effect.gen(function* () {
          const markdownSizes = (wanted: boolean) =>
            Effect.forEach(wanted ? files.filter((f) => MARKDOWN.test(f)) : [], (file) =>
              fs.readFileString(file).pipe(
                Effect.mapError((e) => failure(`cannot read ${file}: ${e.message}`)),
                Effect.map((text) => ({ file, bytes: new TextEncoder().encode(text).length })),
              ),
            );
          const configured = yield* Effect.forEach(rules, configure);
          const facts = yield* Effect.forEach(
            files.filter((f) => SUPPORTED.test(f)),
            (file) =>
              fs.readFileString(file).pipe(
                Effect.mapError((e) => failure(`cannot read ${file}: ${e.message}`)),
                Effect.flatMap((text) =>
                  Result.match(analyze(file, text), {
                    onFailure: (m) => Effect.fail(failure(`syntax error in ${file}: ${m}`)),
                    onSuccess: (facts) => Effect.succeed({ file, facts }),
                  }),
                ),
              ),
          );
          const mdRules = configured.flatMap((r) =>
            r.check.check === "markdown" ? [{ id: r.id, check: r.check }] : [],
          );
          const sizes = yield* markdownSizes(mdRules.length > 0);
          const markdown = yield* Effect.forEach(mdRules, (r) =>
            Effect.forEach(sizes, (s) =>
              markdownFindings(r.id, r.check, ctx.root, s.file, s.bytes).pipe(
                Effect.mapError(failure),
              ),
            ),
          );
          return [
            ...configured.flatMap((r) => {
              const { check } = r;
              return check.check === "markdown"
                ? []
                : facts.flatMap((f) => findings(r.id, check, f.file, f.facts));
            }),
            ...markdown.flat(2),
          ];
        }),
    };
  },
);
