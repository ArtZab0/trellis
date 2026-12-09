Do not declare a function that returns `unknown` or `Promise<unknown>` (also through a local alias).

Why: Returning `unknown` hands the caller an unparsed value and leaves them to guess its contract.

Fix: parse the value at its boundary and return a named domain type.

Credit: rule `anti-slop/no-unknown-returns` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
