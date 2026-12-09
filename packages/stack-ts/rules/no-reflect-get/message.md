Do not call `Reflect.get`.

Why: It bypasses typed property access and the evidence the checker keeps about the property.

Fix: read the property directly, or parse dynamic input into a named type first.

Credit: rule `anti-slop/no-reflect-get` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
