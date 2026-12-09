Do not import a project-local `make<Name>` service constructor into runtime code.

Why: Importing the constructor wires dependencies by hand and skips the Layer that should own them.

Fix: import the owning Layer, `yield*` the service, and let its requirements flow to the composition root. Test files may import constructors.

Credit: rule `anti-slop-effect/no-service-constructor-imports` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
