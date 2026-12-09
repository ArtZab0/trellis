import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

const dir = fileURLToPath(new URL("../vendor/anti-slop", import.meta.url));
const generated = new Set(["MANIFEST.sha256.json", "UPSTREAM.json"]);

const walk = (d: string): ReadonlyArray<string> =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)],
  );

const sha256 = (file: string): string =>
  createHash("sha256")
    .update(readFileSync(join(dir, file)))
    .digest("hex");

const decodeJson = <A, I>(schema: Schema.Codec<A, I>, name: string): A =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema))(readFileSync(join(dir, name), "utf8"));

const manifest = decodeJson(Schema.Record(Schema.String, Schema.String), "MANIFEST.sha256.json");

const upstream = decodeJson(
  Schema.Struct({
    repo: Schema.String,
    commit: Schema.String,
    fetched: Schema.String,
    files: Schema.Array(Schema.String),
  }),
  "UPSTREAM.json",
);

const onDisk = walk(dir)
  .map((f) => relative(dir, f).split(sep).join("/"))
  .filter((f) => !generated.has(f))
  .sort();

describe("vendored anti-slop", () => {
  it("has exactly the files in the manifest", () => {
    expect(onDisk).toEqual(Object.keys(manifest).sort());
  });

  it("every file matches its manifest hash", () => {
    const wrong = onDisk.filter((f) => sha256(f) !== manifest[f]);
    expect(wrong).toEqual([]);
  });

  it("UPSTREAM.json lists exactly the manifest's files", () => {
    expect([...upstream.files].sort()).toEqual(Object.keys(manifest).sort());
  });

  it("records the pinned upstream commit", () => {
    expect(upstream.repo).toBe("https://github.com/dmmulroy/anti-slop");
    expect(upstream.commit).toBe("63dbb09f73438e550a6991dc6d778f979ffbf183");
    expect(upstream.fetched).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("keeps the licence notices", () => {
    expect(onDisk).toContain("LICENSE");
    expect(onDisk).toContain("src/vendor/eslint-stylistic/LICENSE");
  });
});
