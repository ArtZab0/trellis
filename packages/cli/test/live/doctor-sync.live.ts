import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CodeHostShape, githubCodeHost } from "@trellis/github";
import { Effect, FileSystem } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { commands, type Output, runCli } from "../../src/index.js";
import { nodeFileSystem } from "../../src/live/fs.js";

const repo = process.env["TRELLIS_SCRATCH_REPO"] ?? "";
const token = process.env["TRELLIS_SCRATCH_TOKEN"] ?? "";
if (repo === "" || token === "") {
  throw new Error(
    "Set TRELLIS_SCRATCH_REPO (owner/name) and TRELLIS_SCRATCH_TOKEN to run the live suite.",
  );
}

const appJwt = process.env["TRELLIS_APP_JWT"] || undefined;
const host: CodeHostShape = githubCodeHost({
  repo,
  token,
  ...(appJwt === undefined ? {} : { appJwt }),
});
const dir = mkdtempSync(join(tmpdir(), "trellis-live-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = (argv: ReadonlyArray<string>): Promise<Output> =>
  Effect.runPromise(
    runCli(commands, argv, { cwd: dir, connect: () => Effect.succeed(host) }).pipe(
      Effect.provideService(FileSystem.FileSystem, nodeFileSystem),
    ),
  );

/**
 * With the App's JWT, app permissions are readable and expected to be right: exit 0. Without it
 * they cannot be read, so exactly the `app-permissions` lines remain: exit 1, nothing else.
 */
const settled = (out: Output): void => {
  if (appJwt !== undefined) {
    expect(out.exitCode).toBe(0);
    return;
  }
  expect(out.exitCode).toBe(1);
  const lines = out.stdout.split("\n").filter((l) => /^(warning: )?[a-z]+(-[a-z]+)*[ :]/.test(l));
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line).toMatch(/^(warning: )?app-permissions\b/);
  expect(out.stdout).not.toMatch(/^(warning: )?(ruleset|required-check|label|codeowners)\b/m);
};

describe(`live doctor and sync (${repo})`, () => {
  it("sync, break the ruleset, doctor sees it, sync repairs it", async () => {
    try {
      const init = await run(["init", "--owner", "@scratch/core", "--repo", repo]);
      expect(init.exitCode).toBe(0);

      settled(await run(["github", "sync"]));
      settled(await run(["doctor", "--repo", repo]));

      const rulesets = await Effect.runPromise(host.listRulesets());
      const found = rulesets.find((r) => r.name === "trellis");
      expect(found).toBeDefined();
      if (found === undefined) return;
      await Effect.runPromise(
        host.upsertRuleset({ ...found, requiredApprovals: found.requiredApprovals + 1 }),
      );

      const broken = await run(["doctor", "--repo", repo]);
      expect(broken.exitCode).toBe(1);
      expect(broken.stdout).toMatch(/^ruleset\s+trellis:/m);

      settled(await run(["github", "sync"]));
      settled(await run(["doctor", "--repo", repo]));
    } finally {
      await run(["github", "sync"]);
    }
  });
});
