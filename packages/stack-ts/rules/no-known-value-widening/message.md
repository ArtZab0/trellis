Do not annotate a value of known shape with `unknown`, `object` or an open dictionary type.

Why: The explicit broad type throws away what the code already knows, so callers must re-discover it.

Fix: keep the inferred type, check it with `satisfies`, or use a named owner type.

Credit: rule `anti-slop/no-known-value-widening` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
