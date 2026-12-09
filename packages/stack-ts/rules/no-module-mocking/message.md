Do not mock modules in tests (`vi.mock`, `vi.doMock`, `jest.mock`, `jest.unstable_mockModule`).

Why: Module mocks replace code behind the type checker's back and tie tests to import paths.

Fix: pass the dependency through a real interface (an Effect service or Layer) and give the test a faithful implementation.

Credit: rule `anti-slop/no-module-mocking` from dmmulroy/anti-slop @ 63dbb09 (MIT), vendored under packages/stack-ts/vendor/anti-slop/.
