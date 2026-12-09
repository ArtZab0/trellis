import { Effect, FileSystem, Random, Result, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { readOnlyFileSystem, seededRandomLayer, SimClock, simClockLayer } from "../src/index.js";

const draw = (seed: number) =>
  Effect.runPromise(
    Effect.all([Random.next, Random.nextInt, Random.nextIntBetween(0, 1000), Random.next]).pipe(
      Effect.provide(seededRandomLayer(seed)),
    ),
  );

describe("DST-03 SimClock", () => {
  it("starts where told and moves only when advanced", async () => {
    const program = Effect.gen(function* () {
      const clock = yield* SimClock;
      const first = yield* clock.now;
      const second = yield* clock.now;
      yield* clock.advance(250);
      yield* clock.advance(-5);

      return [first, second, yield* clock.now];
    });

    expect(await Effect.runPromise(program.pipe(Effect.provide(simClockLayer(1000))))).toEqual([
      1000, 1000, 1250,
    ]);
  });
});

describe("DST-04 seeded Random", () => {
  it("the same seed gives the same sequence, a different seed does not", async () => {
    expect(await draw(42)).toEqual(await draw(42));
    expect(await draw(42)).not.toEqual(await draw(43));
  });

  it("stays in range", async () => {
    const [unit, integer, bounded] = await draw(0);
    expect(unit).toBeGreaterThanOrEqual(0);
    expect(unit).toBeLessThan(1);
    expect(Number.isInteger(integer)).toBe(true);
    expect(bounded).toBeGreaterThanOrEqual(0);
    expect(bounded).toBeLessThanOrEqual(1000);
  });
});

describe("DST-05 read-only FileSystem", () => {
  const inner = FileSystem.makeNoop({
    exists: () => Effect.succeed(true),
    readFileString: (path) => Effect.succeed(`contents of ${path}`),
  });
  const guarded = readOnlyFileSystem(inner);

  it("reads delegate to the underlying file system", async () => {
    expect(await Effect.runPromise(guarded.readFileString("/a"))).toBe("contents of /a");
    expect(await Effect.runPromise(guarded.exists("/a"))).toBe(true);
  });

  it("writes fail with a PermissionDenied PlatformError", async () => {
    const writes = [
      guarded.writeFileString("/a", "x"),
      guarded.writeFile("/a", new Uint8Array()),
      guarded.makeDirectory("/d"),
      guarded.remove("/a"),
      guarded.rename("/a", "/b"),
    ];

    for (const write of writes) {
      const result = await Effect.runPromise(Effect.result(write));
      expect(Result.isFailure(result) ? result.failure.reason._tag : "no failure").toBe(
        "PermissionDenied",
      );
    }
  });

  const flags = ["w", "wx", "a", "ax", "r+", "w+", "wx+", "a+", "ax+"] as const;

  const writePaths = [
    guarded.writeFile("/a", new Uint8Array()),
    guarded.writeFileString("/a", "x"),
    guarded.makeDirectory("/d", { recursive: true }),
    guarded.makeTempDirectory(),
    guarded.makeTempFile(),
    guarded.remove("/a"),
    guarded.rename("/a", "/b"),
    guarded.copy("/a", "/b"),
    guarded.copyFile("/a", "/b"),
    guarded.chmod("/a", 0o777),
    guarded.chown("/a", 1, 1),
    guarded.link("/a", "/b"),
    guarded.symlink("/a", "/b"),
    guarded.truncate("/a", 0),
    guarded.utimes("/a", 0, 0),
    Effect.scoped(guarded.makeTempDirectoryScoped()),
    Effect.scoped(guarded.makeTempFileScoped()),
    Effect.scoped(guarded.open("/a", { flag: "w" })),
    ...flags.map((flag) => Effect.scoped(guarded.open("/a", { flag }))),
    Stream.make(new Uint8Array([1])).pipe(Stream.run(guarded.sink("/a"))),
    Stream.make(new Uint8Array([1])).pipe(Stream.run(guarded.sink("/a", { flag: "a" }))),
  ];

  it("refuses every write path, including open with a write flag and sink", async () => {
    for (const write of writePaths) {
      const result = await Effect.runPromise(Effect.result(write));
      expect(Result.isFailure(result) ? result.failure.reason._tag : "no failure").toBe(
        "PermissionDenied",
      );
    }
  });
});
