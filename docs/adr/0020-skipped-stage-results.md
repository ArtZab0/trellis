# ADR-0020: `skipped` stage results in GateReport and Certificate

Status: Accepted (2026-12-09)

## Decision

- **Stage verdicts gain `skipped`.** In `results: Record<StageName, …>`, each entry gets `skipped` as a third verdict:
  - GateReport: `pass | fail | skipped`.
  - Certificate: `pass | skipped`.
  The record stays total, so every `StageName` key is still present. EvidenceBundle already uses `pass | fail | skipped`, so the three contracts now agree.
- **Every skipped entry gives a reason.** Each result gains an optional `skipped: SkipReason` field. It is required when the verdict is `skipped` and absent otherwise. `SkipReason` is one of:
  - `not-in-pipeline`: the gate version doesn't ship this stage yet, or the project's tier and config don't enable it.
  - `not-selected`: the run used `trellis gate --stage <name>`, and this is a different stage.
- **A certificate may skip only `not-in-pipeline` stages.** A `--stage` run never issues a certificate, so the Certificate schema allows only that one reason. A stage counts as `not-in-pipeline` only according to the gate code on the default branch (ADR-0008). A PR therefore cannot get a stage skipped by changing gate code.
- **A pass needs at least one stage to run.** If every stage is skipped, the run is not a pass: the gate issues no certificate, and the CLI exits with a usage error.
- **Version.** As with ADR-0017, the contracts stay at `version: 1` and are amended in place, because no GateReport or Certificate has been issued yet. `pnpm gen` regenerates the JSON Schemas, and CONTRACTS §9 is updated in the same PR.

## Why

The gate runs in stages, and M3 ships about 6 of the 17 named stages. A record keyed by every stage cannot describe that, and it also cannot describe a `--stage` rerun, which ADR-0017's `rerun` command depends on. The other option was to leave non-run stages out of the record. Then a stage the gate forgot and a stage it deliberately didn't run would look the same, and a certificate reader could not tell which stages were never checked. An explicit `skipped` with a reason makes that gap visible, and tier policy (M3-07) can require particular stages to pass.

## Consequences

- Policy (M3-07) must treat `skipped` as not-passed for any stage its tier requires.
- Certificate's `bounds`, `traceability` and `trends` are still required. Until their stages exist, the gate fills them with the unmeasured values defined in one place in `packages/gate`. M3-05 and M3-12 revisit them. This ADR does not change those fields.
