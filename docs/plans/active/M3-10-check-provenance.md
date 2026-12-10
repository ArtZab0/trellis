# M3-10: check provenance (GATE-08)

## Goal
Compute a `CheckOrigin` for every test/check, count only independent origins toward traceability and `independentShare`, and keep failing checks blocking. GATE-08: an implementer-added test is `implementer`; the same file after a constitution PR is `human`; spec-compiler output is `spec-generated`; a clause covered only by implementer tests fails traceability.

## Decisions (proposed, 2026-12-10)
- Origin is computed, never declared (ADR-0011, CONTRACTS §9).
- Pure `computeOrigin(evidence)` in `packages/gate`; git history read by a live adapter in `packages/gate/src/live/` via `Process`.
- No contract change: per-origin numbers go into existing `checks.byOrigin`, `independentShare` and stage `summary` records.
- Traceability stage stays M4; M3-10 ships the pure counter and GATE-08 fixtures.
- A constitution-PR commit = a commit whose changes touch `.trellis/constitution*` (open question: or a label/trailer?).
- "Certificate checks block": no certificate if any independent check fails; implementer failures still block via the unit stage.

## Origin rules (first match wins)
1. `spec-generated`: content digest matches a spec-compiler output digest.
2. `external-suite`: file in a pinned external suite whose digest matches.
3. `reference`: differential run against a declared reference.
4. `human`: last change is in a constitution-PR commit.
5. `implementer`: everything else.

## Constraints
- ≤ 300 changed lines per task; `pnpm verify` green at the end. Repo rules (no throw, Effect services, size caps).
- Tests offline: git history from fixture data.

## Acceptance criteria
- The four GATE-08 cases pass as fixtures (implementer / human / spec-generated / implementer-only clause uncovered).
- `checks.byOrigin` and `independentShare` computed from data, not `packages/gate/src/unmeasured.ts`.
- Implementer failures still produce a blocking unit-stage finding.

## Tasks
1. Pure origin classifier: `packages/gate/src/provenance/origin.ts` + property tests.
2. Git evidence adapter: `packages/gate/src/live/provenance-git.ts` + fake-`Process` test.
3. Per-test origin in `stages/tap.ts`, `stages/unit.ts`; `origin.<name>.count/passed` in summary.
4. Certificate aggregation in `run.ts`, `shape.ts`, `unmeasured.ts`; update `test/shape.test.ts`.
5. Traceability counter: `packages/gate/src/provenance/coverage.ts` + property test.
6. GATE-08 fixtures: `packages/gate/test/provenance.test.ts`.
7. Docs: `docs/components/03-gate-and-certificate.md` GATE-08 status.
