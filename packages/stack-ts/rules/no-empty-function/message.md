Do not leave a function body empty.

Why: An empty body is what an agent leaves behind when it stops halfway. It type-checks and does nothing, so the gap stays invisible.

Fix: implement the body. If doing nothing is intended, make that explicit (for example a named no-op that returns a value); only `private` and `protected` constructors may be empty.
