Do not compare or switch on `_tag` by hand outside an Effect catch handler.

Why: Hand-written tag checks drift from the type and skip exhaustiveness.

Fix: use `Match.tag` / `Match.tags` / `Match.tagsExhaustive`, `Predicate.isTagged`, or the tagged enum `$match`.

Credit: rule `anti-slop-effect/no-manual-tag-comparison` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
