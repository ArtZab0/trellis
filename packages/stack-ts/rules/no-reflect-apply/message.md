Do not call `Reflect.apply`.

Why: It bypasses ordinary typed calls, so the checker cannot see arguments or the result.

Fix: call the function directly, or model dynamic dispatch behind a named interface.

Credit: rule `anti-slop/no-reflect-apply` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
