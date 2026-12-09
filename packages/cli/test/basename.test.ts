import { describe, expect, it } from "vitest";
import { basename } from "../src/commands/init.js";

describe("basename", () => {
  it.each([
    ["/home/u/my-app", "my-app"],
    ["/home/u/my-app/", "my-app"],
    ["my-app", "my-app"],
    ["/", "project"],
    ["", "project"],
  ])("basename(%j) is %j", (input, expected) => {
    expect(basename(input)).toBe(expected);
  });
});
