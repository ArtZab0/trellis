Do not declare a function parameter as `unknown` (alone or in a union). `cause` and the subject of a type predicate are allowed.

Why: An `unknown` parameter pushes parsing into the function body, where it is easy to skip.

Fix: accept a named domain type and decode the raw input at the I/O boundary before the call.

Credit: rule `anti-slop/no-unknown-parameters` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
