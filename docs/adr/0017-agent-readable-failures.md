# ADR-0017: Agent-readable failure reports in GateReport

Status: Proposed (M3-13; a human accepts or rejects before M3-01 builds it)

## Decision

- **New field, GateReport only.** `GateReport` gains `failures: StageFailure[]`, one entry per stage that ran and failed, in stage order. It is `[]` when the verdict is `pass`. `Certificate` does not change, because it is only issued on a pass. The shared `fields()` builder stays the same, and the extra field is added only for GateReport.
- **StageFailure shape.**
  - `stage: StageName`
  - `what: Text` (one line, at most 200 chars)
  - `findings: Finding[]` (at most 50) and `truncated: number`
  - `repro: { seed?: number, inputs: Record<Text, Text>, artifact?: Digest }`
  - `rerun: Text`
  - `Finding` is `{ message, file?, line?, rule?, fix? }`. The `fix` text follows the convention `@trellis/rules` errors already use.
- **Rerun is exact and local.** `rerun` is one shell command that reproduces only this stage's failure on a clean checkout of `subject.commit` after `pnpm install`. The default form is `trellis gate --stage <name> [--seed <s>]`, defined by M3-01. A DST failure uses `trellis dst replay --seed <s> --sim <name>` (docs/components/06) once that command exists. Paths in the command are relative to the repo and nothing machine-local is allowed, so the field is deterministic.
- **In reproHash.** `failures` is covered by `reproHash`, like every other field except `issuedAt` and the signature. The same inputs must give the same failures. GATE-03 (name the first failing stage plus a local rerun command) becomes `failures[0]`.
- **No source text.** Findings carry locations, rule ids and tool messages, never excerpts of the code under test. The report is meant to be read by agents, so it must not relay text an author planted in the code. Messages are capped and stripped of control characters.
- **Version.** GateReport stays at `version: 1`, and this ADR amends it in place. That is allowed only because no GateReport has been issued yet: `packages/gate` is empty. From the first release on, any change to a contract's shape bumps its `version`. The CONTRACTS.md edit that comes with this ADR writes that rule down.

## Why

GATE-03 already promises a first failing stage and a rerun command, but only in prose. Until the schema carries those, an agent that hits a failing gate has only `verdict: "fail"` plus a summary of counts. It cannot fix its own PR without a human reading logs. Putting the repro (seed, inputs) and an exact rerun command in the contract gives agents a closed loop. Antithesis's agent loop uses the same idea. Because the field is in `reproHash`, the gate stays deterministic. Leaving out source excerpts keeps the report from becoming an injection channel.

## Open for the reviewer

- The 50-finding and 200-char caps are guesses. M3-01 should measure them against real failing runs and adjust them before release.
- It is not yet settled whether `trellis gate --stage` must skip earlier stages or rerun them. The proposal is to skip them and assume their inputs are the ones in `repro.inputs`.
