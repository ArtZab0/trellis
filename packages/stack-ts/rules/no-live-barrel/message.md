Do not re-export from a `live/` path (`./live/x`, `./live.js`, `#live/x`) outside `src/live/`.

Why: Live layers are wired where they are used, not exposed through barrels. This checks `export ... from` only; importing a live layer and then re-exporting the binding is not detected. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: remove the `export ... from "./live/..."` line and import the live layer in the module that provides it.
