import { execFile } from "node:child_process";
import { Effect, Layer, Option } from "effect";
import { HostLookup } from "../github-access.js";

const run = (file: string, args: ReadonlyArray<string>, cwd: string | undefined) =>
  Effect.promise(
    () =>
      new Promise<Option.Option<string>>((resolve) => {
        execFile(file, [...args], { cwd, timeout: 10_000 }, (error, stdout) => {
          const text = stdout.trim();
          resolve(error !== null || text === "" ? Option.none() : Option.some(text));
        });
      }),
  );

/** Reads git, the environment and `gh` on this machine. */
export const nodeHostLookup = Layer.succeed(HostLookup, {
  originUrl: (cwd) => run("git", ["remote", "get-url", "origin"], cwd),
  envToken: Effect.sync(() => {
    const token = process.env["GITHUB_TOKEN"]?.trim();

    return token === undefined || token === "" ? Option.none() : Option.some(token);
  }),
  ghToken: run("gh", ["auth", "token"], undefined),
});
