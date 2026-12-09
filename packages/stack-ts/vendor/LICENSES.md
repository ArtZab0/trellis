# Vendored third-party sources

Everything under this directory is third-party code, copied unmodified. Each MIT notice is kept next to the code.

| Source | License | Pinned commit | Path |
|---|---|---|---|
| [anti-slop](https://github.com/dmmulroy/anti-slop), Copyright (c) 2026 Dillon Mulroy | MIT | `63dbb09f73438e550a6991dc6d778f979ffbf183` | `vendor/anti-slop/` (notice: `vendor/anti-slop/LICENSE`) |
| [ESLint Stylistic](https://github.com/eslint-stylistic/eslint-stylistic) excerpt (`padding-line-between-statements`), Copyright OpenJS Foundation and other contributors and (c) 2023-PRESENT ESLint Stylistic contributors | MIT | `435c3ea0fd26a5fef9042c4b36b6e165fbbf8d08` (as stated in anti-slop's `src/vendor/eslint-stylistic/UPSTREAM.md`) | `vendor/anti-slop/src/vendor/eslint-stylistic/` (notice: `LICENSE` in that directory) |

Both are compatible with Trellis's Apache-2.0 license (ADR-0010). `vendor/anti-slop/UPSTREAM.json` records the repository, commit and fetch date. `vendor/anti-slop/MANIFEST.sha256.json` lists the sha256 of every copied file; a test checks the tree against it.
