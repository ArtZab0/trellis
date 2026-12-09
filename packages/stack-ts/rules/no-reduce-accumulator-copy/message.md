Do not copy the accumulator inside `reduce` (`Object.assign({}, acc, ...)`, `Array.from(acc)`, `acc.concat(...)`, `acc.slice()` ...).

Why: Copying a growing accumulator on every step makes the reduction quadratic.

Fix: mutate a fresh accumulator you own and return it, or use an iterator pipeline or `flatMap`.

Credit: rule `anti-slop/no-reduce-accumulator-copy` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
