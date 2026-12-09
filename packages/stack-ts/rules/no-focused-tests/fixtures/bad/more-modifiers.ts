bench.skip("a", () => {});
it.skipIf(true)("b", () => {});
it.runIf(true)("c", () => {});
test.fixme("d", () => {});
vi.it.only("e", () => {});
