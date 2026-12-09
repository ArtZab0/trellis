Do not import a module that cannot be resolved.

Why: An import that resolves to nothing is usually a hallucinated path or package name. It fails at run time even when the typecheck was skipped.

Fix: import a module that exists (check the relative path and extension), or add the package to the owning package.json and install it.
