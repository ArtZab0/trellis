import { expect, it } from "vitest";
import { add } from "../add.js";

it("adds two numbers", () => {
  expect(add(1, 2)).toBe(4);
});

it("adds zero", () => {
  expect(add(1, 0)).toBe(1);
});
