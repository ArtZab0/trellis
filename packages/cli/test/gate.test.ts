import { FakeSigner } from "@trellis/certificate";
import { scriptedToolRunner, type Stage, type StageResult } from "@trellis/gate";
import { GateReport } from "@trellis/schema";
import { Effect, FileSystem, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { commands, type GateWiring, runCli } from "../src/index.js";

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(GateReport));

const digest = (char: string) => `sha256:${char.repeat(64)}`;

const facts: GateWiring["facts"] = Effect.succeed({
  subject: { repo: "example/repo", commit: "a".repeat(40) },
  inputs: {
    image: digest("1"),
    lockfile: digest("2"),
    configDigest: digest("3"),
    specDigest: digest("4"),
    constitutionDigest: digest("5"),
  },
  issuedAt: "2026-12-09T00:00:00.000Z",
});

const stage = (name: Stage["name"], result: StageResult): Stage => ({
  name,
  inputs: () => Effect.succeed([]),
  run: () => Effect.succeed(result),
});

const pass: StageResult = { verdict: "pass", summary: {} };

const fail = (what: string): StageResult => ({
  verdict: "fail",
  summary: {},
  what,
  findings: [{ message: `${what} finding`, file: "src/a.ts", line: 3 }],
  repro: { inputs: {} },
});

const seeded: Stage = {
  name: "unit",
  inputs: () => Effect.succeed([]),
  run: (context) => Effect.succeed(context.seed === 7 ? fail("seven is unlucky") : pass),
};

const run = (
  argv: ReadonlyArray<string>,
  stages: ReadonlyArray<Stage>,
  files = new Map<string, string>(),
  signed = false,
) =>
  Effect.runPromise(
    runCli(commands, argv, {
      cwd: "/repo",
      gate: {
        stages,
        tools: scriptedToolRunner(() => ({ exitCode: 0, stdout: "", stderr: "" })).layer,
        facts,
        ...(signed ? { signer: FakeSigner } : {}),
      },
    }).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({
          writeFileString: (path, data) => Effect.sync(() => void files.set(path, data)),
        }),
      ),
    ),
  );

const failing = [
  stage("static", pass),
  stage("unit", fail("unit broke")),
  stage("dst", fail("dst broke")),
];

describe("trellis gate --certify", () => {
  const passing = [stage("static", pass), stage("unit", pass)];

  it("writes an unsigned certificate when no signer is wired", async () => {
    const files = new Map<string, string>();
    const out = await run(["gate", "--certify"], passing, files);

    expect(out.exitCode).toBe(0);
    expect([...files.keys()]).toEqual(["/repo/certificate.json"]);
    expect(out.stdout).toContain("not signed: no OIDC environment");
  });

  it("also writes the bundle when a signer is wired", async () => {
    const files = new Map<string, string>();
    const out = await run(["gate", "--certify"], passing, files, true);

    expect(out.exitCode).toBe(0);
    expect([...files.keys()].toSorted()).toEqual([
      "/repo/certificate.json",
      "/repo/certificate.sigstore.json",
    ]);
    expect(files.get("/repo/certificate.json")).toContain('"commit":"' + "a".repeat(40) + '"');
  });

  it("writes nothing when a stage fails", async () => {
    const files = new Map<string, string>();
    const out = await run(["gate", "--certify"], failing, files, true);

    expect(out.exitCode).toBe(1);
    expect(files.size).toBe(0);
  });

  it("is a usage error with --stage", async () => {
    const files = new Map<string, string>();
    const out = await run(["gate", "--certify", "--stage", "unit"], passing, files, true);

    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("--certify cannot be combined with --stage");
    expect(files.size).toBe(0);
  });
});

describe("trellis gate", () => {
  it("exits 0 when at least one stage ran and all passed", async () => {
    const out = await run(["gate"], [stage("static", pass), stage("unit", pass)]);

    expect(out.exitCode).toBe(0);
    expect(out.stdout).toBe("gate: 2 stage(s) passed (seed 0)\n");
  });

  it("exits 1 and names the first failing stage with its rerun line", async () => {
    const out = await run(["gate"], failing);

    expect(out.exitCode).toBe(1);
    expect(out.stdout).toBe(
      [
        "gate: 2 of 3 stage(s) failed (seed 0): unit, dst",
        "first failing stage: unit",
        "  unit broke",
        "  - src/a.ts:3 unit broke finding",
        "rerun: trellis gate --stage unit --seed 0",
        "",
      ].join("\n"),
    );
  });

  it("exits 2 with 'no stages in pipeline' when the pipeline is empty", async () => {
    const out = await run(["gate"], []);

    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("no stages in pipeline");
  });

  it("exits 2 when the selected stage is not in the pipeline", async () => {
    const out = await run(["gate", "--stage", "dst"], [stage("static", pass)]);

    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("not in the pipeline");
  });

  it("exits 2 with a message for an invalid --stage name, a bad --seed and a bare flag", async () => {
    const stages = [stage("static", pass)];

    const cases: ReadonlyArray<readonly [ReadonlyArray<string>, string]> = [
      [["gate", "--stage", "nope"], "stage"],
      [["gate", "--seed", "x"], "seed"],
      [["gate", "--seed", "-1"], "seed"],
      [["gate", "--stage"], "stage"],
      [
        ["gate", "--seed", "99999999999999999999"],
        "--seed must be an integer from 0 to 4294967295",
      ],
      [["gate", "--seed", "4294967296"], "--seed must be an integer from 0 to 4294967295"],
      [["gate", "--bogus"], "bogus"],
    ];

    for (const [argv, message] of cases) {
      const out = await run(argv, stages);

      expect(out.exitCode).toBe(2);
      expect(out.stderr).toContain(message);
    }
  });

  it("accepts the largest seed, 4294967295", async () => {
    const out = await run(["gate", "--seed", "4294967295"], [stage("static", pass)]);

    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("seed 4294967295");
  });

  it("exits 2 on a defect in a stage", async () => {
    const boom: Stage = { ...stage("unit", pass), run: () => Effect.die(new Error("boom")) };
    const out = await run(["gate"], [boom]);

    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("boom");
  });

  it("exits 2 when no gate is wired", async () => {
    const out = await Effect.runPromise(
      runCli(commands, ["gate"], { cwd: "/repo" }).pipe(
        Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
      ),
    );

    expect(out.exitCode).toBe(2);
  });

  it("--stage runs only that stage", async () => {
    const out = await run(["gate", "--stage", "static", "--json"], failing);
    const report = parse(out.stdout);

    expect(out.exitCode).toBe(0);
    expect(report.results.static.verdict).toBe("pass");
    expect(report.results.unit).toEqual({
      verdict: "skipped",
      skipped: "not-selected",
      summary: {},
    });
  });

  it("--seed reaches the stages and is recorded in the failure", async () => {
    expect((await run(["gate", "--seed", "3"], [seeded])).exitCode).toBe(0);

    const out = await run(["gate", "--seed=7", "--json"], [seeded]);

    expect(out.exitCode).toBe(1);
    expect(parse(out.stdout).failures[0]?.repro.seed).toBe(7);
    expect(parse(out.stdout).failures[0]?.rerun).toBe("trellis gate --stage unit --seed 7");
  });

  it("--json prints the GateReport", async () => {
    const out = await run(["gate", "--json"], failing);
    const report = parse(out.stdout);

    expect(out.exitCode).toBe(1);
    expect(report.version).toBe(1);
    expect(report.failures.map((failure) => failure.stage)).toEqual(["unit", "dst"]);
    expect(report.reproHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("GATE-03: failures[0].rerun, run through the CLI, gives the same failure", async () => {
    const first = parse(
      (await run(["gate", "--seed", "7", "--json"], [seeded, stage("dst", fail("dst broke"))]))
        .stdout,
    );
    const [command, ...argv] = (first.failures[0]?.rerun ?? "").split(" ");

    expect(command).toBe("trellis");

    const again = parse(
      (await run([...argv, "--json"], [seeded, stage("dst", fail("dst broke"))])).stdout,
    );

    expect(again.failures).toEqual([first.failures[0]]);
    expect(again.failures[0]).toEqual(first.failures[0]);
    expect(again.results.unit).toEqual(first.results.unit);
    expect(again.results.unit.verdict).toBe("fail");
  });
});
