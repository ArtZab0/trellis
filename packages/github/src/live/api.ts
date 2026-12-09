import { Effect, Schema } from "effect";
import { CodeHostError } from "../codehost/types.js";

/** How to reach GitHub for one repo. `appJwt` is needed only for `appPermissions`. */
export interface GitHubOptions {
  readonly repo: string;
  readonly token: string;
  readonly appJwt?: string;
  readonly apiUrl?: string;
}

/** The result of one successful API call. */
export interface ApiResponse {
  readonly status: number;
  readonly json: Schema.Json | undefined;
}

/** One REST request: what it is for, where it goes and what it carries. */
export interface ApiRequest {
  readonly operation: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH";
  readonly url: string;
  readonly body?: unknown;
  readonly auth: string;
}

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** Sends one request; a 404 on GET is a normal response, any other status of 400 or more fails. */
export const send = (req: ApiRequest): Effect.Effect<ApiResponse, CodeHostError> =>
  Effect.tryPromise({
    try: async () => {
      const base: RequestInit = {
        method: req.method,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${req.auth}`,
          "x-github-api-version": "2022-11-28",
          "user-agent": "trellis-cli",
        },
      };

      const init: RequestInit =
        req.body === undefined ? base : { ...base, body: JSON.stringify(req.body) };

      const response = await fetch(req.url, init);
      const text = await response.text();
      const json = text === "" ? undefined : parseJson(text);

      return { status: response.status, json };
    },
    catch: (cause) => new CodeHostError({ operation: req.operation, message: String(cause) }),
  }).pipe(
    Effect.flatMap((res) =>
      res.status < 400 || (res.status === 404 && req.method === "GET")
        ? Effect.succeed(res)
        : Effect.fail(
            new CodeHostError({
              operation: req.operation,
              status: res.status,
              message: `${req.method} ${req.url} returned ${String(res.status)}: ${JSON.stringify(res.json)}`,
            }),
          ),
    ),
  );

/** Decodes a response body with `schema`; a mismatch becomes a `CodeHostError` for `operation`. */
export const decode =
  <A>(operation: string, schema: Schema.Codec<A, unknown>) =>
  (json: Schema.Json | undefined): Effect.Effect<A, CodeHostError> =>
    Schema.decodeUnknownEffect(schema)(json).pipe(
      Effect.mapError((issue) => new CodeHostError({ operation, message: String(issue) })),
    );
