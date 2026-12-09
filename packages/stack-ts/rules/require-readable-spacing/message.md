Separate imports, declarations and control-flow statements with blank lines.

Why: Readable grouping keeps generated code reviewable: imports, functions, types, multi-line declarations, returns and blocks each stand apart. Consecutive single-line bindings stay grouped.

Fix: add the blank line. The upstream rule has an autofix that only inserts whitespace (`oxlint --fix`); Trellis does not apply fixes, so edit by hand.

Credit: rule `anti-slop/require-readable-spacing` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
