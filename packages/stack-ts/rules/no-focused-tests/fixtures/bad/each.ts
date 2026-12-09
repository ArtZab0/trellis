it.each([1]).only("a", () => {});
it.only.each([1])("b", () => {});
describe.skip.each([1])("c", () => {});
test.for([1]).skip("d", () => {});
it.each`a`.only("e", () => {});
