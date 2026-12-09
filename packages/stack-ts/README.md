# @trellis/stack-ts

The certified TypeScript stack rule set (also enforced on this repo).

Rule packages live in `rules/<id>/`. `no-any` bans explicit `any` only; implicit any is left to
tsc strict (`noImplicitAny`).
