import { vi } from "vitest";

vi.mock("./dep.js");
vi.doMock("./other.js", () => ({}));
vi["mock"]("./third.js");
