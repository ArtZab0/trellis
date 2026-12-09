import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import {
  type Finding,
  type OxlintPlugin,
  type OxlintRules,
  parseOxlintConfig,
  parseOxlintOutput,
  scopeOf,
} from "../engines/oxlint-config.js";
import { type Engine, EngineError, type LoadedRule, type Violation } from "../types.js";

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
}

const defaultBinary = (): string =>
  fileURLToPath(new URL("../../node_modules/.bin/oxlint", import.meta.url));

const failure = (message: string) => new EngineError({ engine: ID, message });
const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

interface Configured {
  readonly id: string;
  readonly rules: OxlintRules;
}

interface Exec {
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs the binary with no shell. oxlint exits 1 when it reports findings, so a non-zero exit is
 * fine as long as it printed a JSON document; the caller decides. A binary that cannot start
 * (`ENOENT`, `EACCES`) is a failure.
 */
const exec = (binary: string, args: ReadonlyArray<string>, cwd: string) =>
  Effect.callback<Exec, EngineError>((resume) => {
    execFile(
      binary,
      [...args],
      { cwd, maxBuffer: 1 << 30, env: { PATH: process.env["PATH"] ?? "" }, windowsHide: true },
      (error, stdout, stderr) => {
        const code: unknown = error === null ? 0 : (error as { code?: unknown }).code;
        if (typeof code === "string") {
          resume(Effect.fail(failure(`cannot run ${binary}: ${describeCause(error)}`)));
        } else {
          resume(Effect.succeed({ stdout, stderr }));
        }
      },
    );
  });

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
  return JSON.stringify({ categories: { correctness: "off" }, jsPlugins, rules });
};

const toViolations = (
  findings: ReadonlyArray<Finding>,
  owner: ReadonlyMap<string, string>,
  inputs: ReadonlyMap<string, string>,
  root: string,
): ReadonlyArray<Violation> =>
  findings.flatMap((f) => {
    const rule = owner.get(f.ruleKey);
    const file = inputs.get(resolve(root, f.filename));
    return rule === undefined || file === undefined
      ? []
      : [{ rule, file, line: f.line, col: f.col, message: "" }];
  });

const runChunk = (
  options: OxlintOptions,
  config: string,
  files: ReadonlyArray<string>,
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
    );
    const parsed = parseOxlintOutput(stdout);
    if (parsed._tag === "bad") {
      const extra = stderr.trim() === "" ? "" : ` (${stderr.trim().slice(0, 300)})`;
      return yield* failure(`oxlint failed: ${parsed.message}${extra}`);
    }
    return parsed.findings;
  });

const runBatch = (
  options: OxlintOptions,
  batch: ReadonlyArray<Configured>,
  inputs: ReadonlyMap<string, string>,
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
          found.push(...(yield* runChunk(options, path, abs.slice(i, i + CHUNK), root)));
        }
        return toViolations(found, owner, inputs, root);
      }),
    ({ dir }) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  );

const byPosition = (a: Violation, b: Violation): number =>
  a.file.localeCompare(b.file) ||
  a.line - b.line ||
  a.col - b.col ||
  a.rule.localeCompare(b.rule) ||
  a.message.localeCompare(b.message);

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
 * `ctx.root` (no `.oxlintrc.json`, no ignore files). Output is sorted. A syntax error, a crash
 * or a missing binary is an `EngineError`.
 */
export const oxlintEngine = (options: OxlintOptions): Engine => ({
  id: ID,
  decodeConfig: (text) => Effect.asVoid(parseOxlintConfig(text, options.plugins)),
  run: (rules, files, ctx) =>
    Effect.gen(function* () {
      const root = resolve(ctx.root);
      const supported = files.filter((f) => SUPPORTED.test(f));
      if (rules.length === 0 || supported.length === 0) return [];
      const inputs = new Map(supported.map((f) => [resolve(root, f), f] as const));
      const configured = yield* Effect.forEach(rules, (r) => configure(r, options));
      const found = yield* Effect.forEach(batches(configured), (b) =>
        runBatch(options, b, inputs, root),
      );
      return found.flat().sort(byPosition);
    }),
});
