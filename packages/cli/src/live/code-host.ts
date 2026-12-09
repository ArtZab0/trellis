import { githubCodeHost } from "@trellis/github/live/github";
import { Effect } from "effect";
import { resolveRepo, resolveToken } from "../github-access.js";
import type { Context } from "../registry.js";
import { nodeHostLookup } from "./host-lookup.js";

/** The live `Context.connect`: repo from `--repo` or git origin, token from env or `gh`. */
export const connectGitHub =
  (cwd: string): NonNullable<Context["connect"]> =>
  (flag) =>
    Effect.gen(function* () {
      const repo = yield* resolveRepo(flag, cwd);
      const token = yield* resolveToken();

      return githubCodeHost({ repo: `${repo.owner}/${repo.name}`, token });
    }).pipe(Effect.provide(nodeHostLookup));
