Do not import Node built-ins (`node:fs`, `fs`, `path`, ...) outside `src/live/`.

Why: Real I/O lives in `src/live/`; everything else uses Effect services. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: use the `FileSystem`, `Path` or `Process` service from Effect, or move the code that needs the built-in into `src/live/`.
