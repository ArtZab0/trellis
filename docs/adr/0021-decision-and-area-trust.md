# ADR-0021: `Decision` and `AreaTrust` contracts

Status: Accepted (2026-12-10)

## Decision

Two new contracts go into `packages/schema` and CONTRACTS, both at `version: 1`.

- **Decision**: the output of `decide()`.
  - `outcome`: `auto-approve | needs-human | block`.
  - `reasons`: non-empty list of `{ code, message }`. Every outcome other than a plain tier-0 auto-approve explains itself. `code` is a stable string such as `tier-requires-human`, `area-supervised`, `stage-not-passed`, `verifier-advice`, `breaker-open`.
  - `requiredApprovals`: `{ count, reviewers: string[] }`. Present only for `needs-human`. `reviewers` come from CODEOWNERS and the tier.
  - `sampled`: boolean. True when a deterministic sampler (hash of PR number and seed) picks an auto-approved PR for later human audit at `automerge.tier1.samplingRate`. Always false for other outcomes.
  - `tier`: the tier the decision was made for.
  - `certificate`: `present | absent`.
- **AreaTrust**: the trust state of one area.
  - `area`: area name (a feature-map area).
  - `state`: `supervised | earned`.
  - `since`: ISO timestamp of the last transition.
  - `log`: list of transition entries `{ at, from, to, event }`. `event` is one of the earn criteria met (`earn`: `consecutiveCleanMerges`, `minMutationScore`, `require`) or a `demoteOn` event (`escaped_defect | revert | incident`) with a reference (PR number or incident id).
- **Transitions.** `supervised -> earned` when the constitution's `trust.earn` criteria hold. `earned -> supervised` on any `trust.demoteOn` event. Every transition appends a log entry; nothing else changes `state`.
- **Constitution inputs.** `automerge.tier0` (boolean) and `automerge.tier1` (`false` or `{ whenArea: earned, samplingRate }`) decide auto-approve. Tier 1 auto-approves only if every touched area is `earned` and `automerge.tier1` is enabled. Tiers 2 and 3 never auto-approve. The schema in `packages/schema/src/constitution.ts` is not changed.
- **Monotonicity.** Adding a reason (advice, higher tier, open breaker, skipped required stage) never yields a more permissive outcome. Order: `auto-approve < needs-human < block`. Tier 1 may auto-approve only when `automerge.tier0` is also enabled, so a lower tier is never stricter than a higher one.

## Why

Policy (M3-07) and the GitHub app (M3-08) must agree on one shape for a merge decision and for trust state, and both are read by humans in the review inbox. A typed outcome with machine-readable reason codes lets tests prove monotonicity (POL-02) and lets the UI explain a decision. Keeping the transition log inside AreaTrust makes every trust change auditable with its triggering event, as the constitution's `demoteOn` rules require.

## Consequences

- M3-07 adds both schemas, regenerates JSON Schemas with `pnpm gen`, and updates CONTRACTS in the same PR.
- `decide()` stays pure. Where AreaTrust is stored is a separate decision (M3-08, later an ADR); this ADR defines only the shape.
- A `skipped` stage counts as not-passed when the tier requires it (ADR-0020), and yields a `stage-not-passed` reason.
- Adding reason codes later is compatible; changing outcomes or states needs a new ADR.
