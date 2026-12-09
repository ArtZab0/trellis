import { jest } from "@jest/globals";

jest.mock("./dep.js");
jest.unstable_mockModule("./other.js", () => ({}));
