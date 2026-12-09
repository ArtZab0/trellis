it.each([1])("a", () => {});
describe.concurrent("b", () => {});
it.concurrent.each([1])("c", () => {});
