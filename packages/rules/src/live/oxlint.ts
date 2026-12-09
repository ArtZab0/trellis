import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem } from "effect";
import {
  type Finding,
  type OxlintPlugin,
  type OxlintRules,
  parseOxlintConfig,
  type Parsed,
  parseOxlintOutput,
  pluginScopes,
  scopeOf,
} from "../engines/oxlint-config.js";
import { type Engine, type EngineError, type LoadedRule, type Violation } from "../types.js";
import { describeCause, exec, failure, sanitize } from "./oxlint-process.js";

export type { OxlintPlugin } from "../engines/oxlint-config.js";

const ID = "oxlint";

/** The files this engine lints. Others are skipped, like the other adapters. */
const SUPPORTED = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** Files per oxlint process, to stay below command-line length limits. */
const CHUNK = 400;

export interface OxlintOptions {
  /** The JS plugins the engine registers. Rule configs can only use these (plus built-ins). */
  readonly plugins: ReadonlyArray<OxlintPlugin>;
  /** The oxlint executable; default is the pinned one in this package's `node_modules/.bin`. */
  readonly binary?: string;
  /** Kill an oxlint process after this many milliseconds (default 120000). */
  readonly timeoutMs?: number;
}

const TIMEOUT_MS = 120_000;

const defaultBinary = (): string =>
  fileURLToPath(new URL("../../node_modules/.bin/oxlint", import.meta.url));

interface Configured {
  readonly id: string;
  readonly rules: OxlintRules;
}

/** Rules whose ids do not overlap can share one oxlint run; the rest get a run each. */
const batches = (
  configured: ReadonlyArray<Configured>,
): ReadonlyArray<ReadonlyArray<Configured>> => {
  const out: Configured[][] = [];
  for (const c of configured) {
    const fits = out.find((b) =>
      b.every((o) => Object.keys(c.rules).every((k) => !(k in o.rules))),
    );
    if (fits === undefined) out.push([c]);
    else fits.push(c);
  }
  return out;
};

/**
 * The generated config: default categories off (only the configured rules run), the plugins the
 * batch uses, and the rules. Nothing is discovered from the project.
 */
const configText = (batch: ReadonlyArray<Configured>, options: OxlintOptions): string => {
  const rules = batch.reduce<Record<string, ReadonlyArray<unknown>>>(
    (all, c) => ({ ...all, ...c.rules }),
    {},
  );
  const used = new Set(Object.keys(rules).map(scopeOf));
  const jsPlugins = options.plugins.filter((p) => used.has(p.name)).map((p) => p.entry);
  const plugins = pluginScopes(Object.keys(rules));
  return JSON.stringify({
    categories: { correctness: "off" },
    ...(plugins.length === 0 ? {} : { plugins }),
    jsPlugins,
    rules,
  });
};

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/** oxlint counts columns in UTF-8 bytes; ESLint (and editors) count UTF-16 units. */
const utf16Col = (text: string, line: number, byteCol: number): number => {
  const lineText = text.split(LINE_BREAK)[line - 1] ?? "";
  return (
    Buffer.from(lineText, "utf8")
      .subarray(0, byteCol - 1)
      .toString("utf8").length + 1
  );
};

const toViolations = (
  findings: ReadonlyArray<Finding>,
  owner: ReadonlyMap<string, string>,
  inputs: ReadonlyMap<string, string>,
  texts: ReadonlyMap<string, string>,
  root: string,
): ReadonlyArray<Violation> =>
  findings.flatMap((f) => {
    const rule = owner.get(f.ruleKey);
    const abs = resolve(root, f.filename);
    const file = inputs.get(abs);
    return rule === undefined || file === undefined
      ? []
      : [
          {
            rule,
            file,
            line: f.line,
            col: utf16Col(texts.get(abs) ?? "", f.line, f.col),
            message: "",
          },
        ];
  });

interface Expect {
  readonly files: number;
  readonly rules: number;
}

const runChunk = (
  options: OxlintOptions,
  config: string,
  files: ReadonlyArray<string>,
  expected: Expect,
  root: string,
): Effect.Effect<ReadonlyArray<Finding>, EngineError> =>
  Effect.gen(function* () {
    const { stdout, stderr } = yield* exec(
      options.binary ?? defaultBinary(),
      [
        "-c",
        config,
        "--disable-nested-config",
        "--no-ignore",
        "--format",
        "json",
        "--threads",
        "1",
        ...files,
      ],
      root,
      options.timeoutMs ?? TIMEOUT_MS,
    );
    const parsed = parseOxlintOutput(stdout);
    if (parsed._tag === "bad") {
      const extra = stderr.trim() === "" ? "" : ` (${stderr.trim()})`;
      return yield* failure(sanitize(`oxlint failed: ${parsed.message}${extra}`, root));
    }
    return yield* checkCounts(parsed, expected, stderr, root);
  });

/** oxlint must have linted every file and enabled every configured rule, or a rule ran silently off. */
const checkCounts = (
  parsed: Parsed,
  expected: Expect,
  stderr: string,
  root: string,
): Effect.Effect<ReadonlyArray<Finding>, EngineError> => {
  if (parsed.files < expected.files) {
    return Effect.fail(
      failure(
        sanitize(
          `oxlint linted ${String(parsed.files)} of ${String(expected.files)} files${stderr.trim() === "" ? "" : `: ${stderr.trim()}`}`,
          root,
        ),
      ),
    );
  }
  if (parsed.rules < expected.rules) {
    return Effect.fail(
      failure(
        `oxlint enabled ${String(parsed.rules)} of ${String(expected.rules)} configured rules`,
      ),
    );
  }
  return Effect.succeed(parsed.findings);
};

const runBatch = (
  options: OxlintOptions,
  batch: ReadonlyArray<Configured>,
  inputs: ReadonlyMap<string, string>,
  texts: ReadonlyMap<string, string>,
  root: string,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => {
        const dir = await mkdtemp(join(tmpdir(), "trellis-oxlint-"));
        const path = join(dir, "oxlintrc.json");
        await writeFile(path, configText(batch, options));
        return { dir, path };
      },
      catch: (e) => failure(`cannot write the oxlint config: ${describeCause(e)}`),
    }),
    ({ path }) =>
      Effect.gen(function* () {
        const owner = new Map(
          batch.flatMap((c) => Object.keys(c.rules).map((k) => [k, c.id] as const)),
        );
        const abs = [...inputs.keys()];
        const found: Finding[] = [];
        for (let i = 0; i < abs.length; i += CHUNK) {
          const chunk = abs.slice(i, i + CHUNK);
          const expected = { files: chunk.length, rules: owner.size };
          found.push(...(yield* runChunk(options, path, chunk, expected, root)));
        }
        return toViolations(found, owner, inputs, texts, root);
      }),
    ({ dir }) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  );

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

const byPosition = (a: Violation, b: Violation): number =>
  cmp(a.file, b.file) ||
  cmp(a.line, b.line) ||
  cmp(a.col, b.col) ||
  cmp(a.rule, b.rule) ||
  cmp(a.message, b.message);

const configure = (
  rule: LoadedRule,
  options: OxlintOptions,
): Effect.Effect<Configured, EngineError> =>
  Effect.gen(function* () {
    if (rule.configText._tag === "None") {
      return yield* failure(`rule ${rule.pkg.id} has no config for the oxlint engine`);
    }
    const rules = yield* parseOxlintConfig(rule.configText.value, options.plugins).pipe(
      Effect.mapError((e) => failure(`rule ${rule.pkg.id}: config ${e.message}`)),
    );
    return { id: rule.pkg.id, rules };
  });

/**
 * The `oxlint` engine (ADR-0019). Runs the pinned oxlint binary once per batch of rules (one
 * batch unless two rules configure the same rule id) with a generated config in a temp dir:
 * `-c`, `--disable-nested-config`, `--no-ignore`, `--format json`, `--threads 1`, the files
 * passed explicitly and the engine's own JS plugins as `jsPlugins`. Nothing is discovered from
 * `ctx.root` (no `.oxlintrc.json`, no ignore files). Input files are read through the FileSystem
 * service (an unreadable one is an `EngineError`) and columns are converted to UTF-16. Output is
 * sorted. A syntax error, a crash, a timeout or a missing binary is an `EngineError`.
 */
export const oxlintEngine = (
  options: OxlintOptions,
): Effect.Effect<Engine, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const engine: Engine = {
      id: ID,
      decodeConfig: (text) => Effect.asVoid(parseOxlintConfig(text, options.plugins)),
      run: (rules, files, ctx) =>
        Effect.gen(function* () {
          const root = resolve(ctx.root);
          const supported = files.filter((f) => SUPPORTED.test(f));
          if (rules.length === 0 || supported.length === 0) return [];
          const inputs = new Map(supported.map((f) => [resolve(root, f), f] as const));
          const texts = new Map<string, string>();
          for (const [abs, file] of inputs) {
            texts.set(
              abs,
              yield* fs
                .readFileString(abs)
                .pipe(Effect.mapError((e) => failure(`cannot read ${file}: ${e.message}`))),
            );
          }
          const configured = yield* Effect.forEach(rules, (r) => configure(r, options));
          const found = yield* Effect.forEach(batches(configured), (b) =>
            runBatch(options, b, inputs, texts, root),
          );
          return found.flat().sort(byPosition);
        }),
    };
    return engine;
  });
