import { Match, Predicate } from "effect";

export const a = (x: { _tag: "A" | "B" }): number =>
  Match.value(x).pipe(
    Match.tag("A", () => 1),
    Match.tag("B", () => 2),
    Match.exhaustive,
  );
export const b = (x: unknown): boolean => Predicate.isTagged(x, "A");
export const c = (x: { name: string }): boolean => x.name === "A";
