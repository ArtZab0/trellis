# @trellis/gate

The deterministic gate: stages, certificate.

Known limitation: a direct `Date.now`, `Math.random` or `fetch` in stage code is caught only by lint, not at run time (stage code is loaded from main per ADR-0008).
