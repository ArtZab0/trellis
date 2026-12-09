import { loadProject } from "@trellis/core";
import {
  CodeHostError,
  desiredSettings,
  recordedFake,
  requiredAppPermissions,
} from "@trellis/github";
import { Effect, FileSystem } from "effect";
import { describe, expect, it } from "vitest";
import { commands, type Output, runCli } from "../src/index.js";
import { memoryFs } from "./memory-fs.js";

const root = "/work/acme";

type Fake = ReturnType<typeof recordedFake>;

const run = (
  files: Map<string, string>,
  argv: ReadonlyArray<string>,
  fake?: Fake,
): Promise<Output> =>
  Effect.runPromise(
    runCli(commands, argv, {
      cwd: root,
      ...(fake === undefined ? {} : { connect: () => Effect.succeed(fake.host) }),
    }).pipe(Effect.provideService(FileSystem.FileSystem, memoryFs(files))),
  );

const project = async (): Promise<Map<string, string>> => {
  const files = new Map<string, string>();
  await run(files, ["init", "--owner", "@acme/core", "--repo", "acme/acme"]);

  return files;
};

describe("CLI-03 trellis github sync", () => {
  it("applies the settings to an empty host and lists what it created", async () => {
    const files = await project();
    const fake = recordedFake("acme/acme", { appPermissions: requiredAppPermissions });
    const out = await run(files, ["github", "sync"], fake);

    const loaded = await Effect.runPromise(
      loadProject(root).pipe(Effect.provideService(FileSystem.FileSystem, memoryFs(files))),
    );

    const want = desiredSettings(loaded.constitution, loaded.features);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain(`created  ruleset ${want.ruleset.name}`);
    expect(out.stdout).toContain("CODEOWNERS");
    const ops = fake.calls.map((c) => c.op);
    expect(ops).toContain("upsertRuleset");
    expect(fake.calls).toContainEqual(
      expect.objectContaining({ op: "writeFile", path: "CODEOWNERS", text: want.codeowners }),
    );

    for (const label of want.labels) {
      expect(fake.calls).toContainEqual({ op: "upsertLabel", label });
    }
  });

  it("a second run against the same host makes no write calls", async () => {
    const files = await project();
    const fake = recordedFake("acme/acme", { appPermissions: requiredAppPermissions });
    await run(files, ["github", "sync"], fake);
    const before = fake.calls.length;
    const out = await run(files, ["github", "sync"], fake);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Nothing to change");
    expect(fake.calls.slice(before)).toEqual([]);
  });

  it("does not write CODEOWNERS behind an active ruleset; warns with a PR hint and exits 1", async () => {
    const files = await project();
    const fake = recordedFake("acme/acme", { appPermissions: requiredAppPermissions });
    await run(files, ["github", "sync"], fake);
    await Effect.runPromise(fake.host.writeFile("CODEOWNERS", "* @someone\n", "hand edit"));
    const before = fake.calls.length;
    const out = await run(files, ["github", "sync"], fake);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain("warning: codeowners CODEOWNERS");
    expect(out.stdout).toContain("trellis init");
    expect(out.stdout).toContain("PR");
    expect(fake.calls.slice(before).map((c) => c.op)).not.toContain("writeFile");
  });

  it("warns about app permissions it cannot fix and exits 1", async () => {
    const out = await run(
      await project(),
      ["github", "sync"],
      recordedFake("acme/acme", { appPermissions: { ...requiredAppPermissions, checks: "read" } }),
    );

    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain("warning: app-permissions checks: needs write, has read");
  });

  it("a project that does not load is a config error, exit 2", async () => {
    const files = await project();
    files.set(`${root}/.trellis/constitution.yaml`, "version: 1\nhumans: nope\n");
    const out = await run(files, ["github", "sync"], recordedFake("acme/acme"));
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toMatch(/constitution\.yaml:\d+:/);
  });

  it("a failing GitHub read is a GitHub error, exit 2", async () => {
    const fake = recordedFake("acme/acme");

    const broken = {
      ...fake,
      host: {
        ...fake.host,
        listRulesets: () =>
          Effect.fail(new CodeHostError({ operation: "listRulesets", message: "boom" })),
      },
    };

    const out = await run(await project(), ["github", "sync"], broken);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("GitHub: boom");
  });

  it("--json matches the snapshot", async () => {
    const out = await run(
      await project(),
      ["github", "sync", "--json"],
      recordedFake("acme/acme", { appPermissions: { ...requiredAppPermissions, checks: "read" } }),
    );

    expect(out.stdout).toMatchSnapshot();
  });
});
