import { Context, Data, type Effect, type Option } from "effect";

/** How a file changed between base and head. */
export type DiffChange = "added" | "modified" | "deleted";

/** One changed file: its path and its text at base and at head (`none` when absent on that side). */
export interface DiffFile {
  readonly path: string;
  readonly change: DiffChange;
  readonly baseText: Option.Option<string>;
  readonly headText: Option.Option<string>;
}

/** The change set a PR makes, as a list of files. */
export type Diff = ReadonlyArray<DiffFile>;

/** The diff could not be read: no git, an unknown ref or a failed command. */
export class DiffError extends Data.TaggedError("DiffError")<{
  readonly base: string;
  readonly detail: string;
}> {}

/** The commits a diff was read between, as full object ids. */
export interface Revisions {
  readonly base: string;
  readonly head: string;
}

export interface DiffSourceShape {
  /** The resolved commit ids `diff` reads between. */
  readonly revisions: (base: Option.Option<string>) => Effect.Effect<Revisions, DiffError>;
  /** The diff from `base` (a git ref; `none` means the merge base with `origin/main`) to HEAD. */
  readonly diff: (base: Option.Option<string>) => Effect.Effect<Diff, DiffError>;
}

/** Supplies the PR diff to the `classify` stage. */
export class DiffSource extends Context.Service<DiffSource, DiffSourceShape>()(
  "trellis/DiffSource",
) {}
