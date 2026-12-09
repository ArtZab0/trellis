Do not chain an array `filter` and `map` (in either order) on a known array.

Why: Each pass allocates a full intermediate array and the pair hides one transformation in two steps.

Fix: use `.values().filter(...).map(...).toArray()`, a single `flatMap`, or one loop.

Credit: rule `anti-slop/no-array-filter-map` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
