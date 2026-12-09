Do not declare an `enum`.

Why: Enums emit runtime code and have surprising semantics; closed sets are literal unions. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: replace `enum E { A, B }` with `type E = "A" | "B"`.
