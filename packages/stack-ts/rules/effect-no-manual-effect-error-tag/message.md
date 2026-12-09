Do not branch on `_tag` (or `reason._tag`) by hand inside `Effect.catch`, `catchAll` or `catchIf`.

Why: Manual tag checks in a broad handler are exactly what the typed tagged-error handlers exist for, and they lose exhaustiveness.

Fix: use `Effect.catchTag` / `Effect.catchTags`, or `Effect.catchReason` / `Effect.catchReasons` for a tagged reason.

Credit: rule `anti-slop-effect/no-manual-effect-error-tag` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
