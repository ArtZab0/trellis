import { Schema } from "effect";

const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number });

export const decodePoint = Schema.decodeUnknownEffect(Schema.fromJsonString(Point));

export const encode = (p: unknown) => JSON.stringify(p);
