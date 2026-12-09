Do not use `typeof` checks to narrow values; allowed only inside a type guard (a function returning `x is T`) and for `typeof x === "undefined"` existence probes.

Why: A `typeof` branch narrows a representation without establishing a contract. Values should be decoded at the boundary.

Fix: decode with an Effect Schema at the I/O boundary, then branch on the domain value.

Credit: rule `anti-slop/no-runtime-typeof` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
