Do not declare a dictionary whose value type is `unknown`, `any`, `object`, `{}` or a union containing one of them.

Why: Such a dictionary promises nothing about its values, so every reader must guess.

Fix: use a value type owned by the domain or derived from a schema, and parse external payloads before inserting them.

Credit: rule `anti-slop/no-unsafe-dictionary-type` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
