Do not write an object literal with a string `_tag` property by hand.

Why: A literal `_tag` object bypasses the constructor that owns the type, so the shape can drift unnoticed.

Fix: use the Schema tagged `.make`, the tagged class or error constructor, or the `Data.taggedEnum` variant constructor. Match patterns such as `Match.when({ _tag: ... })` are allowed.

Credit: rule `anti-slop-effect/no-manual-tagged-construction` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
