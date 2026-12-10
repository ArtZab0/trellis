import { Effect, FileSystem, Option, Schema } from "effect";
import { readOrMarker } from "./input-digests.js";

const decodeScripts = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)) }),
  ),
);

/** One workspace package: its directory relative to the repo root and its package scripts. */
export interface WorkspacePackage {
  readonly dir: string;
  readonly scripts: Readonly<Record<string, string>>;
}

/** The directories a `pnpm-workspace.yaml` lists as `- <dir>/*`, in file order. */
export const workspaceBases = (yaml: string): ReadonlyArray<string> =>
  yaml.split("\n").flatMap((line) => {
    const match = /^\s*-\s*["']?([^"'*\s]+)\/\*["']?\s*$/.exec(line);

    return match?.[1] === undefined ? [] : [match[1]];
  });

const packageAt = (root: string, dir: string) =>
  Effect.map(readOrMarker(`${root}/${dir}/package.json`), (text) =>
    Option.map(
      decodeScripts(text),
      (found): WorkspacePackage => ({ dir, scripts: found.scripts ?? {} }),
    ),
  );

const entriesOf = (root: string, base: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.readDirectory(`${root}/${base}`).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
  );

/**
 * The packages of the pnpm workspace at `root`, sorted by directory. A root without
 * `pnpm-workspace.yaml` is one package, `.`.
 */
export const workspacePackages = (root: string) =>
  Effect.gen(function* () {
    const yaml = yield* readOrMarker(`${root}/pnpm-workspace.yaml`);
    const bases = yaml.startsWith("missing:") ? [] : workspaceBases(yaml);

    const dirs =
      bases.length === 0
        ? ["."]
        : (yield* Effect.forEach(bases, (base) =>
            Effect.map(entriesOf(root, base), (names) => names.map((name) => `${base}/${name}`)),
          )).flat();

    const found = yield* Effect.forEach(dirs, (dir) => packageAt(root, dir));

    return found
      .flatMap((one) => Option.toArray(one))
      .toSorted((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  });
