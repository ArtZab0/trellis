Functions take at most 4 parameters.

Why: Long positional lists are easy to misorder and hard to extend. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: pass one options object instead of several positional parameters.
