Do not chain literal comparisons of one value in nested ternaries.

Why: A ternary ladder over one value is a hand-rolled match with no exhaustiveness check.

Fix: use `Match` from Effect (for example `Match.value(x).pipe(Match.when(...), Match.orElse(...))`).

Credit: rule `anti-slop-effect/prefer-effect-match` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
