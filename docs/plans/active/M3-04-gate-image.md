# M3-04: pinned gate container image

## Goal
Publish a pinned gate container image by digest and record that digest in `.trellis/trellis.yaml` (`gate.image`). The image is what M3-05 and M3-06 run on.

## Decisions (proposed, 2026-12-09)
- **Registry.** `ghcr.io/artzab0/trellis-gate`, pushed by a GitHub Actions workflow using `GITHUB_TOKEN` (`packages: write`).
- **Contents.** Node at the `.nvmrc` version; pnpm at the `packageManager` version in `package.json` (installed with `npm i -g`, not corepack; check.sh asserts the versions match); a pinned semgrep binary (ADR-0009). Browsers are left out: a commented stub marks where Playwright goes when drive needs it.
- **Base.** `node:<ver>-bookworm-slim`, pinned by digest. apt sources are pinned to a Debian snapshot date.
- **Reproducibility.** CI builds twice with `SOURCE_DATE_EPOCH` and BuildKit `rewrite-timestamp=true`, then compares the digests. Any difference that remains is written to `docs/questions/M3-04.md`.
- **Trigger.** The workflow runs on changes to the Dockerfile, `.nvmrc`, the tool versions, or the workflow itself, and on `workflow_dispatch`. A new digest reaches `trellis.yaml` through a normal PR, never a bot commit to main.

## Constraints
- No new file format and no contract change: `gate.image` already exists (docs/CONTRACTS.md).
- Every version (base, semgrep, pnpm, apt snapshot) is pinned in one place: build args in the Dockerfile.
- ≤ 300 changed lines per task.

## Acceptance criteria
- `docker build` succeeds locally and in CI. Inside the container, `node --version`, `pnpm --version` and `semgrep --version` match the pins.
- The workflow pushes to ghcr and prints the digest. The double build either produces identical digests or a documented difference.
- `.trellis/trellis.yaml` `gate.image` holds the real `ghcr.io/...@sha256:...` value, and `pnpm verify` is green.

## Tasks
1. `tooling/gate-image/Dockerfile` + `.dockerignore`, plus a small test or check script that asserts the image's tool versions match the pins.
2. `.github/workflows/gate-image.yml`: build ×2, compare digests, push on main, write the digest to the job summary.
3. After the first publish, a PR that puts the digest into `.trellis/trellis.yaml`, plus `docs/questions/M3-04.md` if the rebuild isn't reproducible.
