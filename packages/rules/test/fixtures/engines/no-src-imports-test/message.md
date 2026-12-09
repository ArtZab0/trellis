Production code in src/ must not import from test/. Move shared code out of test/ into src/.

Fix: move the shared code from `test/` into `src/` and import it from there.
