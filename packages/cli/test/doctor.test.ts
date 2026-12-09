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

const project = async (): Promise<Map<string, string>> => {
  const files = new Map<string, string>();
  await run(files, ["init", "--owner", "@acme/core", "--repo", "acme/acme"]);

  return files;
};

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

type State = NonNullable<Parameters<typeof recordedFake>[1]>;

/** A fresh `trellis init` project, and the fake state that matches what it wants. */
const settled = async (): Promise<{ files: Map<string, string>; state: State }> => {
  const files = await project();

  const loaded = await Effect.runPromise(
    loadProject(root).pipe(Effect.provideService(FileSystem.FileSystem, memoryFs(files))),
  );

  const want = desiredSettings(loaded.constitution, loaded.features);

  return {
    files,
    state: {
      rulesets: [want.ruleset],
      labels: want.labels,
      files: { CODEOWNERS: want.codeowners },
      appPermissions: requiredAppPermissions,
    },
  };
};

const drifted = async (change: (state: State) => State) => {
  const { files, state } = await settled();

  return run(files, ["doctor", "--json"], recordedFake("acme/acme", change(state)));
};

const kinds = (out: Output): ReadonlyArray<string> =>
  (JSON.parse(out.stdout) as { drift: ReadonlyArray<{ kind: string }> }).drift.map((d) => d.kind);

describe("CLI-02 trellis doctor", () => {
  it("exits 0 when GitHub matches the project", async () => {
    const { files, state } = await settled();
    const out = await run(files, ["doctor"], recordedFake("acme/acme", state));
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("No drift");
  });

  it("reports a missing ruleset and exits 1", async () => {
    const out = await drifted((s) => ({ ...s, rulesets: [] }));
    expect(out.exitCode).toBe(1);
    expect(kinds(out)).toEqual(["ruleset"]);
  });

  it("reports a required check the ruleset lacks", async () => {
    const out = await drifted((s) => ({
      ...s,
      rulesets: (s.rulesets ?? []).map((r) => ({ ...r, requiredChecks: ["trellis/gate"] })),
    }));

    expect(out.exitCode).toBe(1);
    expect(kinds(out)).toEqual(["required-check"]);
    expect(out.stdout).toContain("trellis/policy");
  });

  it("reports a missing label", async () => {
    const out = await drifted((s) => ({ ...s, labels: (s.labels ?? []).slice(1) }));
    expect(out.exitCode).toBe(1);
    expect(kinds(out)).toEqual(["label"]);
  });

  it("reports CODEOWNERS that differ", async () => {
    const out = await drifted((s) => ({ ...s, files: { CODEOWNERS: "* @someone\n" } }));
    expect(out.exitCode).toBe(1);
    expect(kinds(out)).toEqual(["codeowners"]);
  });

  it("reports app permissions that are too low, as not fixable by sync", async () => {
    const out = await drifted((s) => ({
      ...s,
      appPermissions: { ...requiredAppPermissions, checks: "read" },
    }));

    expect(out.exitCode).toBe(1);
    expect(kinds(out)).toEqual(["app-permissions"]);
    expect(out.stdout).toContain("needs write, has read");
    const { files, state } = await settled();

    const text = await run(
      files,
      ["doctor"],
      recordedFake("acme/acme", { ...state, appPermissions: {} }),
    );

    expect(text.stdout).toContain("needs a human");
  });

  it("a project that does not load is a config error, exit 2, before GitHub is asked", async () => {
    const files = await project();
    files.set(`${root}/.trellis/constitution.yaml`, "version: 1\nhumans: nope\n");
    const out = await run(files, ["doctor"]);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toMatch(/constitution\.yaml:\d+:/);
  });

  it("exits 2 when no GitHub connection can be made", async () => {
    const out = await run(await project(), ["doctor"]);
    expect(out.exitCode).toBe(2);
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

    const out = await run(await project(), ["doctor"], broken);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("GitHub: boom");
  });

  it("--json matches the snapshot", async () => {
    const out = await drifted(() => ({}));
    expect(out.stdout).toMatchSnapshot();
  });
});
