import { Context, Effect, Option } from "effect";
import { ConfigError } from "./registry.js";

/** A GitHub repository. */
export interface RepoRef {
  readonly owner: string;
  readonly name: string;
}

/** What the machine knows; the live layer reads git, the environment and `gh`. */
export interface HostLookupShape {
  /** The `origin` remote URL of the repo at `cwd`, if there is one. */
  readonly originUrl: (cwd: string) => Effect.Effect<Option.Option<string>>;
  /** The `GITHUB_TOKEN` environment variable, if set and non-empty. */
  readonly envToken: Effect.Effect<Option.Option<string>>;
  /** The output of `gh auth token`, if `gh` is installed and logged in. */
  readonly ghToken: Effect.Effect<Option.Option<string>>;
}

export class HostLookup extends Context.Service<HostLookup, HostLookupShape>()(
  "trellis/HostLookup",
) {}

const SLUG = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const REMOTE = /^(?:[a-z+]+:\/\/(?:[^@/]+@)?[^/:]+(?::\d+)?\/|[^@/:]+@[^:/]+:)(.+?)\/?$/;

const parseSlug = (text: string): Option.Option<RepoRef> => {
  const match = SLUG.exec(text.replace(/\.git$/, ""));
  const [, owner, name] = match ?? [];

  return owner === undefined || name === undefined ? Option.none() : Option.some({ owner, name });
};

/** Reads `owner/name` out of an https or ssh remote URL. */
export const parseRemote = (url: string): Option.Option<RepoRef> => {
  const path = REMOTE.exec(url.trim())?.[1];

  return path === undefined ? Option.none() : parseSlug(path);
};

/** `--repo owner/name` if given, else the `origin` remote; neither → `ConfigError`. */
export const resolveRepo = (
  flag: string | undefined,
  cwd: string,
): Effect.Effect<RepoRef, ConfigError, HostLookup> =>
  Effect.gen(function* () {
    if (flag !== undefined) {
      const parsed = parseSlug(flag);

      if (Option.isSome(parsed)) return parsed.value;

      return yield* new ConfigError({
        message: `--repo must look like owner/name, got "${flag}".`,
      });
    }

    const lookup = yield* HostLookup;
    const origin = yield* lookup.originUrl(cwd);
    const parsed = Option.flatMap(origin, parseRemote);

    if (Option.isSome(parsed)) return parsed.value;

    return yield* new ConfigError({
      message:
        "Cannot tell which GitHub repository to use: pass --repo owner/name, or run inside a git checkout whose origin remote points at GitHub.",
    });
  });

/** `GITHUB_TOKEN`, else `gh auth token`; neither → `ConfigError` naming both. */
export const resolveToken = (): Effect.Effect<string, ConfigError, HostLookup> =>
  Effect.gen(function* () {
    const lookup = yield* HostLookup;
    const fromEnv = yield* lookup.envToken;

    if (Option.isSome(fromEnv)) return fromEnv.value;
    const fromGh = yield* lookup.ghToken;

    if (Option.isSome(fromGh)) return fromGh.value;

    return yield* new ConfigError({
      message:
        "No GitHub token found: set the GITHUB_TOKEN environment variable, or log in with `gh auth login` so `gh auth token` works.",
    });
  });
