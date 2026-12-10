import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Option } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { gitDiffSource, parseNameStatus } from "../src/live/git-diff.js";

const dir = mkdtempSync(join(tmpdir(), "trellis-git-diff-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const git = (...args: ReadonlyArray<string>): string =>
  execFileSync("git", [...args], { cwd: dir, encoding: "utf8" }).trim();

const commit = (message: string): string => {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", message);

  return git("rev-parse", "HEAD");
};

describe("parseNameStatus", () => {
  it("pairs statuses with paths and skips unknown letters", () => {
    expect(parseNameStatus("A\0a.ts\0D\0b.ts\0X\0c.ts\0")).toEqual([
      { change: "added", path: "a.ts" },
      { change: "deleted", path: "b.ts" },
    ]);
  });
});

describe("gitDiffSource", () => {
  it("reads added, modified and deleted files between two commits", async () => {
    git("init", "-q");
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/keep.ts"), "one\n");
    writeFileSync(join(dir, "src/gone.ts"), "bye\n");
    const base = commit("base");

    writeFileSync(join(dir, "src/keep.ts"), "two\n");
    writeFileSync(join(dir, "src/new.ts"), "new\n");
    rmSync(join(dir, "src/gone.ts"));
    commit("head");

    const files = await Effect.runPromise(gitDiffSource(dir).diff(Option.some(base)));
    const byPath = new Map(files.map((file) => [file.path, file]));

    expect(files).toHaveLength(3);
    expect(byPath.get("src/keep.ts")).toEqual({
      path: "src/keep.ts",
      change: "modified",
      baseText: Option.some("one\n"),
      headText: Option.some("two\n"),
    });
    expect(byPath.get("src/new.ts")?.baseText).toEqual(Option.none());
    expect(byPath.get("src/new.ts")?.headText).toEqual(Option.some("new\n"));
    expect(byPath.get("src/gone.ts")?.change).toBe("deleted");
    expect(byPath.get("src/gone.ts")?.headText).toEqual(Option.none());
  });

  it("resolves revisions to full commit ids", async () => {
    const head = git("rev-parse", "HEAD");
    const revisions = await Effect.runPromise(gitDiffSource(dir).revisions(Option.some("HEAD~1")));

    expect(revisions).toEqual({ base: git("rev-parse", "HEAD~1"), head });
  });

  it("rejects an option-looking base instead of passing it to git", async () => {
    const error = await Effect.runPromise(
      Effect.flip(gitDiffSource(dir).diff(Option.some("--output=injected.txt"))),
    );

    expect(error._tag).toBe("DiffError");
    expect(existsSync(join(dir, "injected.txt"))).toBe(false);
  });

  it("fails with DiffError, not none, when a file cannot be read", async () => {
    const base = git("rev-parse", "HEAD");

    writeFileSync(join(dir, "src/other.ts"), "o\n");
    commit("other");
    git("update-ref", "refs/heads/broken", "HEAD");
    const blob = git("rev-parse", "HEAD:src/other.ts");

    rmSync(join(dir, ".git/objects", blob.slice(0, 2), blob.slice(2)), { force: true });
    const error = await Effect.runPromise(Effect.flip(gitDiffSource(dir).diff(Option.some(base))));

    expect(error._tag).toBe("DiffError");
  });

  it("fails with DiffError on an unknown ref", async () => {
    const error = await Effect.runPromise(
      Effect.flip(gitDiffSource(dir).diff(Option.some("no-such-ref"))),
    );

    expect(error._tag).toBe("DiffError");
  });
});
