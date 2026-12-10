<div align="center">

# Trellis

**Certify that AI-written software isn't slop: by construction, not by vibes.**

LLMs propose. Deterministic checkers decide.

[![CI](https://github.com/ArtZab0/trellis/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ArtZab0/trellis/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
![Status: pre-alpha](https://img.shields.io/badge/status-pre--alpha-orange.svg)
![TypeScript + Effect](https://img.shields.io/badge/stack-TypeScript%20%2B%20Effect-3178c6.svg)

[Why](#why) · [How it works](#how-it-works) · [Quick start](#quick-start) · [CLI](#cli) · [Roadmap](#roadmap) · [Contributing](#contributing)

</div>

> [!WARNING]
> Trellis is under active development and not yet released. APIs, contracts and the CLI may change. Star or watch the repo to follow progress.

## Why

Coding agents write code faster than people can review it. Reviewing more isn't the fix. Trellis makes the machine prove each change:

- **Slop can't be written.** A narrow certified stack makes whole classes of defects impossible or mechanically detectable.
- **Every build is judged the same way twice.** A deterministic gate gives the same verdict for the same inputs, with no LLM judges, no network and no wall clock.
- **Specs come from scenarios, not essays.** People approve concrete scenarios, and Trellis compiles them into a consistent, checkable spec.

Trellis is agent-agnostic. It doesn't care which model or tool wrote the code, only whether the code passes.

## How it works

```mermaid
flowchart LR
  A[Agent opens PR] --> R[Rules<br/>certified stack]
  R --> G[Deterministic gate<br/>static · stack-rules · unit · build · …]
  G -->|all pass| C[Signed certificate]
  G -->|any fail| F[Agent-readable failures<br/>+ exact rerun command]
  F --> A
  C --> P[Policy<br/>tier × trust → approve / human / block]
```

| Piece | What it does |
|---|---|
| **Certified stack** (`stack-ts-v1`) | 46 rules: no `any`, no `as`, no `throw`, I/O only behind Effect services, size and complexity caps, anti-slop checks, no suppressions. Trellis enforces it on its own code. |
| **Gate** | Runs stages under simulated time, seeded randomness and no network. If a stage reads the real clock or the network, it fails with `NondeterminismError`. |
| **Gate report and certificate** | Results are canonical JSON with a `reproHash`. A failing report names the first failing stage and the exact command to reproduce it locally. |
| **Policy** | Decides whether a change merges by itself, needs a human or is blocked, based on the change's risk tier and the area's trust history. |

Details: [Architecture](docs/ARCHITECTURE.md) · [Contracts](docs/CONTRACTS.md) · [Decisions (ADRs)](docs/adr/)

## Quick start

Trellis isn't published to npm yet. Run it from source:

```bash
git clone https://github.com/ArtZab0/trellis.git
cd trellis
pnpm install          # Node 26, pnpm 10
pnpm verify           # format, build, typecheck, lint, test, deps, stack rules
pnpm trellis --help
```

## CLI

| Command | What it does |
|---|---|
| `trellis init` | Scaffold `.trellis/` (config and constitution) in a project |
| `trellis doctor` | Check that the project and repo settings match the constitution |
| `trellis github sync` | Apply the constitution to GitHub: branch rules, labels, `CODEOWNERS` |
| `trellis check` | Run the project's rule set (the certified stack on this repo) |
| `trellis rules rebaseline` | Ratchet a rule's baseline. Baselines can only go down. |
| `trellis gate` | Run the deterministic gate: `--stage <name>`, `--seed <n>`, `--json` |

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| M0 | Bootstrap: monorepo, CI, tooling | ✅ Done |
| M1 | Contracts and config: schemas, `init`, `doctor`, `github sync` | ✅ Done |
| M2 | Rules engine and certified stack | ✅ Done |
| M3 | Gate, certificate, policy, GitHub App | 🚧 In progress |
| M4 | Spec system core | Planned |
| M5 | Deterministic simulation, state machines, mutation, perf | Planned |
| M6 | Features, drivers, replay, diffs, evidence | Planned |
| M7 | Control plane (review inbox, replay viewer, trust dashboard) | Planned |
| M8 | Orchestration, correction ledger, drift | Planned |
| M9 | Spec interviewer, spec packs, evals, launch | Planned |

Full exit criteria: [docs/MILESTONES.md](docs/MILESTONES.md).

## Repository layout

```
packages/   schema · core · rules · stack-ts · gate · dst · spec · evidence · github · cli · …
apps/       control-plane · github-app
packs/      stack-ts-v1 and spec packs
docs/       architecture, contracts, ADRs, milestones, component specs
```

See [AGENTS.md](AGENTS.md) for the full map.

## Contributing

Trellis is built mostly by coding agents under human review, and the same rules apply to everyone:

1. Read [HANDOFF.md](HANDOFF.md) and [AGENTS.md](AGENTS.md).
2. Pick an unblocked task from [`tasks/backlog.yaml`](tasks/backlog.yaml).
3. Keep PRs small, with no suppressions and no weakened tests. `pnpm verify` must pass.
4. Contract, ADR and constitution changes need a human-approved PR.

## License

[Apache-2.0](LICENSE)
