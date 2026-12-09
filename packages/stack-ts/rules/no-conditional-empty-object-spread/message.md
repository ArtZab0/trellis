Do not spread `cond ? { ... } : {}` into an object to omit a field.

Why: The empty-object branch hides property omission inside an expression and loses the shape of the result.

Fix: build the object in separate statements and add the property only when it is present.

Credit: rule `anti-slop/no-conditional-empty-object-spread` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
