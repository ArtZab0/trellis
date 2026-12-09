Do not declare a lifecycle as a union of three or more string literals. This applies to a type alias or a property (interface, type literal or class field) named `status`, `state`, `phase`, `stage`, `step` or `lifecycle`, in any case and also as a word at the end of the name (`orderStatus`, `OrderState`, `order_status`, `ORDER_STATUS`; not `estate` or `misstep`). Unions of two literals are allowed, and so is any union inside a `*.machine.ts` file.

Why: State with a lifecycle is a declared machine, so its transitions are explicit and can be checked. `null` and `undefined` members do not hide a union, and `Readonly<>` and `NonNullable<>` are looked through. Known limits: a lifecycle written as an `as const` object, and a parenthesized union, are not detected. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: declare the states in an XState-compatible definition object in a `*.machine.ts` module and derive the type from it instead of writing the literals again.
