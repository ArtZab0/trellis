import { Effect } from "effect";

export const a = Effect.catchAll((e: { _tag: "A" | "B" }) =>
  e._tag === "A" ? Effect.succeed(1) : Effect.succeed(2),
);
export const b = Effect.catch((e: { _tag: "A" | "B" }) => {
  switch (e._tag) {
    case "A":
      return Effect.succeed(1);
    default:
      return Effect.succeed(2);
  }
});
export const c = Effect.catchIf(
  (e: { _tag: "A" | "B" }) => e._tag === "A",
  (e: { _tag: "A" | "B" }) => Effect.succeed(e._tag === "A" ? 1 : 2),
);
