import { Effect, Exit, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decode, send } from "../src/live/api.js";

const stubFetch = (status: number, body: string) => {
  const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));
  vi.stubGlobal("fetch", fetchStub);

  return fetchStub;
};

const req = (method: "GET" | "POST", body?: unknown) => ({
  operation: "op",
  method,
  url: "https://api.example/x",
  auth: "tok",
  ...(body === undefined ? {} : { body }),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("send", () => {
  it("sends auth headers and a JSON body, and parses the JSON answer", async () => {
    const fetchStub = stubFetch(200, '{"a":1}');
    const res = await Effect.runPromise(send(req("POST", { b: 2 })));
    expect(res).toEqual({ status: 200, json: { a: 1 } });
    const [url, init = {}] = fetchStub.mock.calls[0] ?? [""];
    expect(url).toBe("https://api.example/x");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"b":2}');
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
  });

  it("an empty body is undefined json", async () => {
    stubFetch(200, "");
    expect(await Effect.runPromise(send(req("GET")))).toEqual({ status: 200, json: undefined });
  });

  it("a 404 on GET is a normal response", async () => {
    stubFetch(404, "{}");
    expect((await Effect.runPromise(send(req("GET")))).status).toBe(404);
  });

  it("a 404 on POST fails with the status", async () => {
    stubFetch(404, "{}");
    const exit = await Effect.runPromiseExit(send(req("POST")));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("404");
  });

  it("a 500 fails", async () => {
    stubFetch(500, "boom");
    expect(Exit.isFailure(await Effect.runPromiseExit(send(req("GET"))))).toBe(true);
  });

  it("a network error fails", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    expect(Exit.isFailure(await Effect.runPromiseExit(send(req("GET"))))).toBe(true);
  });
});

describe("decode", () => {
  const schema = Schema.Struct({ n: Schema.Number });

  it("returns the parsed value", async () => {
    expect(await Effect.runPromise(decode("op", schema)({ n: 1 }))).toEqual({ n: 1 });
  });

  it("a mismatch fails with a CodeHostError naming the operation", async () => {
    const exit = await Effect.runPromiseExit(decode("myop", schema)({ n: "x" }));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("myop");
  });
});
