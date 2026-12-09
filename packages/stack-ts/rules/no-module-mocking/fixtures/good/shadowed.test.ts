const vi = { mock: (_path: string): void => undefined };
const jest = { doMock: (_path: string): void => undefined };
const other = { mock: (_path: string): void => undefined };

vi.mock("./a.js");
jest.doMock("./b.js");
other.mock("./c.js");
