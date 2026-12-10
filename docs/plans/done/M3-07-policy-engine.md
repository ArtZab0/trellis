# M3-07: policy engine and area trust state machine (POL-01..03)

## Goal
A pure `decide()` that maps a certificate, tier, area trust and constitution to a merge decision, plus a pure state machine for per-area trust.

## Decisions (proposed, 2026-12-09)
- **Pure, no persistence.** M3-07 ships pure functions only. Trust state is saved later, with M3-08 (a JSONL ledger or Postgres in M7), and that choice gets its own ADR.
- **New contract types.** `Decision` and `AreaTrust` go into `packages/schema` and CONTRACTS through ADR-0021, which is proposed and needs a human to accept it before task 2 starts.
- **Later-milestone inputs.** Breaker state (M8), consecutive clean merges and mutation score are plain inputs to `decide()` and to `transition()`. M3-07 does not compute them.
- **Two-human rule.** Changes under `paths.tier3` need two human approvals. The constitution has no separate list of security paths.
- **Skipped stages.** Per ADR-0020, a `skipped` stage counts as not-passed when the tier requires it.
- **Sampler.** It is deterministic: sha256 of `<PR number>:<seed>` taken mod 10000 (ADR-0021), compared against the sampling rate.

## Constraints
- Lives in `packages/core/src/policy/` and `packages/core/src/trust/`. No I/O.
- ≤ 300 changed lines per task.

## Acceptance criteria
- POL-01: a decision-table test covers every combination of tier × trust × certificate status × breaker.
- POL-02: property test of monotonicity: raising the tier or lowering trust never makes a decision more permissive.
- POL-03: over 10k seeded inputs, the sampler is within ±1% of its configured rate.
- Each trust transition is a pure function of (state, event) and is logged with the event that caused it.

## Tasks
1. Write ADR-0021 (Decision and AreaTrust types) as proposed, and wait for the human.
2. Add the schema types and the CONTRACTS section, then run `pnpm gen`.
3. Write `decide()` with the POL-01 table and POL-02 property tests.
4. Write the sampler (POL-03) and the area trust `transition()` (`supervised ⇄ earned`).
