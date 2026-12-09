import { describe, expect, it } from "vitest";
import { parseArgv } from "../src/args.js";

describe("parseArgv", () => {
  it("splits command, positionals and flags", () => {
    expect(parseArgv(["github", "sync", "--repo", "a/b", "--json"])).toEqual({
      command: "github",
      positionals: ["sync"],
      flags: { repo: "a/b", json: true },
    });
  });

  it("the last of a repeated flag wins", () => {
    expect(parseArgv(["x", "--a", "1", "--a=2"]).flags).toEqual({ a: "2" });
  });

  it("--x=y sets a value; --a=b=c splits at the first equals sign", () => {
    expect(parseArgv(["--x=y", "--a=b=c"]).flags).toEqual({ x: "y", a: "b=c" });
  });

  it("an empty value after = stays an empty string", () => {
    expect(parseArgv(["--a="]).flags).toEqual({ a: "" });
  });

  it("a trailing flag is a bare boolean", () => {
    expect(parseArgv(["x", "--json"]).flags).toEqual({ json: true });
  });

  it("a flag followed by a flag is a bare boolean", () => {
    expect(parseArgv(["--a", "--b", "v"]).flags).toEqual({ a: true, b: "v" });
  });

  it("a bare -- is a flag with an empty name", () => {
    expect(parseArgv(["x", "--"]).flags).toEqual({ "": true });
  });

  it("an empty-string token is a positional", () => {
    expect(parseArgv(["x", ""]).positionals).toEqual([""]);
  });

  it("keeps --__proto__=1 as an own key", () => {
    const { flags } = parseArgv(["--__proto__=1"]);
    expect(Object.hasOwn(flags, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(flags)).toBe(Object.prototype);
  });

  it("no tokens gives no command", () => {
    expect(parseArgv([])).toEqual({ command: undefined, positionals: [], flags: {} });
  });
});
