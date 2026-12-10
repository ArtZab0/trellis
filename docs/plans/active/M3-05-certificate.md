# M3-05: certificate issuance, Sigstore signing, verification (GATE-05)

## Goal
Turn a passing GateReport into a signed Certificate, and add a library that verifies one. GATE-05: verification rejects a wrong signer identity, modified JSON, or a certificate for a different commit.

## Decisions (proposed, 2026-12-09)
- **Package.** A new `packages/certificate` holds the issuer and the verifier. It depends on `schema` and `core` only. Gate, policy and the GitHub App all depend on it. `docs/ARCHITECTURE.md` dependency direction and the depcruise rules are updated.
- **Signing.** Sigstore keyless signing with GitHub OIDC, using `@sigstore/sign` behind an Effect `Signer` service whose live adapter is in `src/live/`. The signature is a DSSE envelope next to the certificate, and is not part of `reproHash`.
- **Trusted identity.** The signer must be `https://github.com/ArtZab0/trellis/.github/workflows/trellis-gate.yml@refs/heads/main`, issued by `https://token.actions.githubusercontent.com`. The identity is a parameter of `verify`, so user projects pass their own.
- **Transparency log.** `verify` requires a Rekor inclusion proof.
- **Unmeasured fields.** `bounds`, `traceability` and `trends` keep the explicit unmeasured values in `packages/gate/src/unmeasured.ts` until M3-12 and M4.
- **Tests offline.** The tests use a fake `Signer` and recorded Sigstore bundles as fixtures. They make no live Fulcio or Rekor calls.

## Constraints
- No contract change: Certificate and GateReport exist in `packages/schema`.
- Typed errors (`Data.TaggedError`) for each verification failure: `WrongIdentity`, `DigestMismatch`, `SubjectMismatch`, `NoTlogEntry`, `InvalidSignature`.
- ≤ 300 changed lines per task.

## Acceptance criteria
- `issue(report)` succeeds only when the report passes, and copies subject, inputs and reproHash from it.
- `verify(bundle, {identity, commit})` accepts a valid recorded bundle and rejects each GATE-05 case with its tagged error.
- `pnpm verify` is green.

## Tasks
1. Create the `packages/certificate` scaffold, update the architecture and depcruise rules, and write the pure `issue()` with fixture and property tests.
2. Add the `Signer` service and its live `@sigstore/sign` adapter, plus the fake signer. Add `signCertificate`, which produces a DSSE bundle.
3. Write the `verify` library with `@sigstore/verify`, the identity, commit and tlog checks, and the GATE-05 tests over recorded bundles.
4. Wire it into `trellis gate --certify` to emit `certificate.json` and its bundle. Signing itself runs in CI from M3-09.
