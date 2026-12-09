it.each([1])("a", () => {}).only;
it.each([1])("b", () => {}).skip("c");
