import { Data, Match } from "effect";

type Shape = Data.TaggedEnum<{ Circle: { readonly r: number } }>;
const { Circle } = Data.taggedEnum<Shape>();
export const a = Circle({ r: 1 });
export const b = Match.when({ _tag: "A" }, () => 1);
export const c = { kind: "A", value: 1 };
