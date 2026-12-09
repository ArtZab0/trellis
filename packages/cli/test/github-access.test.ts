import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vitest";
import { HostLookup, resolveRepo, resolveToken } from "../src/github-access.js";
import { ConfigError } from "../src/index.js";

const lookup = (found: { readonly origin?: string; readonly env?: string; readonly gh?: string }) =>
  Layer.succeed(HostLookup, {
    originUrl: () => Effect.succeed(Option.fromUndefinedOr(found.origin)),
    envToken: Effect.succeed(Option.fromUndefinedOr(found.env)),
    ghToken: Effect.succeed(Option.fromUndefinedOr(found.gh)),
  });

const ok = <A>(
  effect: Effect.Effect<A, ConfigError, HostLookup>,
  found: Parameters<typeof lookup>[0],
) => Effect.runPromise(effect.pipe(Effect.provide(lookup(found))));

const err = <A>(
  effect: Effect.Effect<A, ConfigError, HostLookup>,
  found: Parameters<typeof lookup>[0],
) => Effect.runPromise(effect.pipe(Effect.provide(lookup(found)), Effect.flip));

describe("repo resolution", () => {
  it("flag beats remote", async () => {
    const got = await ok(resolveRepo("a/b", "/w"), {
      origin: "https://github.com/x/y.git",
    });

    expect(got).toEqual({ owner: "a", name: "b" });
  });

  it("reads an https origin", async () => {
    const got = await ok(resolveRepo(undefined, "/w"), {
      origin: "https://github.com/x/y.git",
    });

    expect(got).toEqual({ owner: "x", name: "y" });
  });

  it("reads an ssh origin (scp and ssh:// forms)", async () => {
    for (const origin of [
      "git@github.com:x/y.git",
      "ssh://git@github.com/x/y",
      "https://github.com/x/y",
    ]) {
      expect(await ok(resolveRepo(undefined, "/w"), { origin })).toEqual({
        owner: "x",
        name: "y",
      });
    }
  });

  it("no flag and no usable remote is a ConfigError naming --repo", async () => {
    for (const found of [{}, { origin: "not a url" }]) {
      const error = await err(resolveRepo(undefined, "/w"), found);
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.message).toContain("--repo");
    }
  });

  it("a malformed --repo is a ConfigError", async () => {
    const error = await err(resolveRepo("nope", "/w"), {});
    expect(error).toBeInstanceOf(ConfigError);
  });
});

describe("token resolution", () => {
  it("GITHUB_TOKEN beats gh auth token", async () => {
    expect(await ok(resolveToken(), { env: "e", gh: "g" })).toBe("e");
  });

  it("falls back to gh auth token", async () => {
    expect(await ok(resolveToken(), { gh: "g" })).toBe("g");
  });

  it("neither is a ConfigError (exit 2) naming both options", async () => {
    const error = await err(resolveToken(), {});
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toContain("GITHUB_TOKEN");
    expect(error.message).toContain("gh auth");
  });
});
