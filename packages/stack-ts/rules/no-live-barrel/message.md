Do not re-export from a `live/` path outside `src/live/`.

Why: Live layers are wired where they are used, not exposed through barrels. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: remove the `export ... from "./live/..."` line and import the live layer in the module that provides it.
