Do not leave a placeholder body or a "not implemented" failure.

Why: A body that only returns nothing or an empty cast, or a failure that says "not implemented" or "TODO", is unfinished work that looks finished to the type checker.

Fix: implement the behaviour, or remove the function. Do not stub it with `return;`, `return {} as T` or `Effect.fail("not implemented")`.
