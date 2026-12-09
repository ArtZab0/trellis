Do not declare a type alias that resolves to `unknown` (including unions with it).

Why: A named alias hides `unknown` from every place that uses it.

Fix: keep `unknown` visible where it is parsed, or use the parsed domain type.

Credit: rule `anti-slop/no-unknown-type-aliases` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
