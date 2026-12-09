# M3-01: Gate runner (GATE-02, GATE-03)

## Goal
Build the deterministic gate runner and `trellis gate`. The runner runs declared stages under GateServices, where there is no network, the clock is simulated and the random source is seeded. It merges stage results in declared order and produces a `GateReport` with ADR-0017 failures and a `reproHash`. Real stages are M3-02. This task proves the machinery with fake stages.

## Decisions (owner, 2026-12-09)
- **Unrun stages are `skipped`, with a reason.** This is a contract change covered by **ADR-0020 (proposed)**, which must be accepted before task 1 merges.
- **Wall-clock and network reads fail with a typed `NondeterminismError`.** A stage's error type changes from `never` to `NondeterminismError`, and the runner records such an error as a failed stage.
- **The simulated services live in `packages/dst`.** They are a minimal start on dst; M5 extends them.
- **Scope covers the runner and the CLI.** The CLI is `trellis gate [--stage <name>] [--seed <n>] [--json]`. Certificate issuance and signing are M3-05. Running real tools (the Process service) is M3-02.

## Design
- **Stage:** `{ name: StageName, inputs: (ctx) => Effect<Digest[]>, run: (ctx) => Effect<StageResult, NondeterminismError, GateServices> }`. `StageResult` is `pass`, or `fail` with ADR-0017 failure parts: `what`, `findings` and `repro.inputs`. The stage list is fixed and ordered. Stages may run concurrently, but results merge in declared order, so the output never depends on scheduling.
- **GateServices** (implemented in `packages/dst/src`, with no I/O):
  - `SimClock`: deterministic time that advances only when told to. Stages read time from it.
  - The gate overrides Effect's built-in `Clock` with a tripwire. Reading it, i.e. reading the wall clock, fails the stage with `NondeterminismError`. Effect's Clock can't carry a typed error, so the tripwire dies with a tagged defect, and the runner turns exactly that defect into a typed `NondeterminismError`. Any other defect stays a defect, and the run fails with exit code 2.
  - `Random`: seeded from `--seed`. The default seed is 0, and the seed is recorded in `repro`.
  - Read-only `FileSystem`: a wrapper whose writes fail. The live FS underneath is wired only in `src/live/`.
  - Network: the gate provides an `HttpClient` tripwire. Any request fails with `NondeterminismError`.
- **Runner** (`packages/gate/src`, with no I/O):
  - Selected stages run. Stages the runner doesn't know get `skipped: not-in-pipeline`, and `--stage` marks the other stages `skipped: not-selected`.
  - All selected stages run, even after a failure, so an agent gets every failure in one run. `failures` follows stage order, so `failures[0]` is the first failing stage (GATE-03).
  - Every failure gets an exact `rerun` command: `trellis gate --stage <name> --seed <n>`. Paths are relative to the repo.
  - Each failure keeps at most 50 findings, with any excess counted in `truncated`. `what` is at most 200 characters, and control characters are stripped. These caps are ADR-0017's guesses: record the finding counts seen in tests in the PR description.
  - `reproHash` is a sha256 over canonical JSON of the report, leaving out `issuedAt`. Reuse the canonical-hash helper that rule locks already use (M2-06), or move it into `schema`/`core` if `gate` can't import it.
  - The fields no stage measures yet (`bounds`, `traceability`, `trends`, the `checks` counts) take the unmeasured values defined in one module, `gate/src/unmeasured.ts` (ADR-0020 consequences).
  - `issuedAt` comes from `SimClock`'s source, which the CLI fills from the live clock in `live/`. Because `issuedAt` is left out of `reproHash`, the hash stays deterministic.
- **CLI `trellis gate`:**
  - Exit codes:
    - 0: at least one stage ran and every stage that ran passed.
    - 1: a stage failed.
    - 2: usage, config or engine error, a defect, or no stage ran.
  - The human output names the first failing stage and prints its `rerun` line. `--json` prints the GateReport.
  - M3-01 ships with no real stages, so on this repo the command exits 2 ("no stages in pipeline"). Tests inject fake stages.

## Constraints
- AGENTS.md rules apply: no throw, `any`, `as` or `!`. All I/O goes in `src/live/`, and files stay at most 300 lines.
- Dependency direction: `gate` may use `schema`, `core`, `rules` and `dst`. `dst` depends only on `schema` and effect. The `cli` stays thin.
- The deterministic layers must not import anything from `src/live/`.

## Acceptance criteria
- **GATE-02:** tests plant a stage that reads Effect's `Clock`, and another that makes an `HttpClient` request. Each stage fails with `NondeterminismError` in `failures`. A stage that uses `SimClock` and the seeded `Random` passes.
- **GATE-03:** if any stage fails, the report has a `fail` stage and no certificate is produced, as the runner's return type makes impossible. `failures[0]` names the first failing stage in declared order, and its `rerun` is `trellis gate --stage <name> --seed <n>`. A test runs that rerun through the CLI and gets the same failure.
- **Determinism:**
  - Running the same stages and inputs twice gives an identical `reproHash`.
  - Fake stages that finish in random wall-time order, simulated with delays that vary by seed, give the same report.
  - A property test checks that the merged order is independent of completion order.
- **Contracts:**
  - The GateReport and Certificate schemas match ADR-0020 and ADR-0017.
  - `pnpm gen` output is committed.
  - The schema tests cover these cases: a skip without a reason is rejected; a Certificate containing `fail` or `not-selected` is rejected; a report where every stage is skipped is not a pass.
- **CLI tests:** exit codes 0, 1 and 2, `--stage`, `--seed`, `--json`, and the "no stages" case.
- `pnpm verify` is green, and `trellis check` is clean with zero baselines.

## Tasks
1. **Contracts.**
   - ADR-0020 schema changes: `skipped` plus `SkipReason`. Add ADR-0017's `failures`/`StageFailure` to GateReport.
   - Run `pnpm gen`, and add the schema tests.
   - Update CONTRACTS §9. In docs/components/03, add `trend` to the M3 stage list (as ADR-0014 requires) and add `--seed` to the CLI synopsis.
2. **dst.** Add `SimClock`, the seeded `Random` layer, the read-only FileSystem wrapper, the Clock and HttpClient tripwires, and `NondeterminismError`, each with unit tests.
3. **gate.** Build the stage model, the runner, the ordered merge, the failure shaping (caps and `rerun`), `reproHash` and `unmeasured.ts`. Include the GATE-02, GATE-03 and determinism tests.
4. **cli.** Add `trellis gate` with its flags, exit codes and output, plus the live wiring and the CLI tests.

Tasks 2 and 3 can run in parallel after task 1 merges, because they touch different packages. Task 3 codes against the dst interfaces, so finish task 2 first if that's simpler. Then task 4. One reviewer pass covers the whole feature before the PRs.
