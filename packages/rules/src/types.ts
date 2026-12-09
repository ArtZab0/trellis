import type { Baseline, RulePackage } from "@trellis/schema";
import { Context, Data, type Effect, type Option } from "effect";
import type { LoadError } from "@trellis/core";

/** One place a rule fired. Lines and columns are 1-based. */
export interface Violation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly col: number;
  readonly message: string;
  readonly fix?: string;
}

/** A rule's `message.md`, parsed at load (RULES-06). Each field is trimmed; headline and fix are one line. */
export interface RuleMessage {
  readonly headline: string;
  readonly fix: string;
  readonly body: string;
}

/** A rule package read from disk: its manifest and its fixture files. */
export interface LoadedRule {
  /** The rule's directory (`<root>/<id>`). */
  readonly dir: string;
  readonly pkg: RulePackage;
  /** The parsed `message.md`. */
  readonly message: RuleMessage;
  /** The raw `config` file text, already validated at load; `none` when `config` is unset. */
  readonly configText: Option.Option<string>;
  /** The decoded `baseline.json`, already checked at load; `none` when `baseline` is unset. */
  readonly baseline: Option.Option<Baseline>;
  /** Fixture file paths relative to `dir`, sorted. */
  readonly fixtures: {
    readonly bad: ReadonlyArray<string>;
    readonly good: ReadonlyArray<string>;
  };
}

/** An engine failed to run (crashed, bad output, ...). */
export class EngineError extends Data.TaggedError("EngineError")<{
  readonly engine: string;
  readonly message: string;
}> {}

/** An engine rejected a rule's config file; `message` says what is wrong with it. */
export class EngineConfigError extends Data.TaggedError("EngineConfigError")<{
  readonly message: string;
}> {}

/** Where a run happens. Engines that match paths read `root` (an absolute directory). */
export interface RunContext {
  readonly root: string;
}

/** Runs rules of one engine over files. `id` is the manifest's `engine` value. */
export interface Engine {
  readonly id: string;
  /**
   * Where `testRule` runs the fixtures (default `"rule"`): with `root` = the rule directory, or
   * with `"fixtures"` the bad files with `root` = the `fixtures.bad` directory and the good files
   * with `root` = the `fixtures.good` directory, so fixtures can mirror a project layout. Not part
   * of any contract: it only changes how an engine's own fixtures are run.
   */
  readonly fixtureRoot?: "rule" | "fixtures";
  /** Validates the text of a rule's `config` file at load time (ADR-0018). */
  readonly decodeConfig: (text: string) => Effect.Effect<void, EngineConfigError>;
  readonly run: (
    rules: ReadonlyArray<LoadedRule>,
    files: ReadonlyArray<string>,
    ctx: RunContext,
  ) => Effect.Effect<ReadonlyArray<Violation>, EngineError>;
}

/** The registered engines, keyed by engine id. */
export class Engines extends Context.Service<Engines, ReadonlyMap<string, Engine>>()(
  "trellis/Engines",
) {}

/** Why a rule package cannot be used. */
export type RuleLoadReason =
  | "missing-fixtures"
  | "empty-fixtures"
  | "unreadable-fixtures"
  | "missing-message"
  | "missing-fix"
  | "id-mismatch"
  | "invalid-config"
  | "invalid-baseline"
  | "locked-rule"
  | "duplicate-id";

/** A rule package is structurally wrong. Names the rule, the path and the fix. */
export class RuleLoadError extends Data.TaggedError("RuleLoadError")<{
  readonly reason: RuleLoadReason;
  readonly rule: string;
  readonly path: string;
  readonly message: string;
  readonly fix: string;
}> {}

/** Every way loading one rule package can fail. */
export type RulePackageError = RuleLoadError | LoadError;
