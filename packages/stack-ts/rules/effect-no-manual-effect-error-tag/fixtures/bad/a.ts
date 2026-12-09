import { Effect } from "effect";

export const a = Effect.catchAll((e: { _tag: "A" | "B" }) => (e._tag === "A" ? Effect.succeed(1) : Effect.succeed(2)));
export const b = Effect.catchAll((e: { _tag: "A" | "B" }) => {
  switch (e._tag) {
    case "A":
      return Effect.succeed(1);
    default:
      return Effect.succeed(2);
  }
});
export const c = Effect.catchAll((e: { reason: { _tag: "R" } }) =>
  e.reason._tag === "R" ? Effect.succeed(1) : Effect.succeed(2),
);
