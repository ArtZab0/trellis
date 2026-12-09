Do not type a function parameter as the broad `object` (directly, in a union, or through a local alias).

Why: `object` accepts anything non-primitive, so the function trusts a value nobody described.

Fix: accept a named owner type, and parse external input at its boundary before calling.

Credit: rule `anti-slop/no-object-parameters` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
