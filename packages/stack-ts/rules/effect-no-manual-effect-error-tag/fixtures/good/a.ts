import { Effect } from "effect";

export const a = Effect.catchTag("A", () => Effect.succeed(1));
export const b = Effect.catchAll((e: { message: string }) => Effect.succeed(e.message));
