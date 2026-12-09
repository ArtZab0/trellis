import { Context, Data, Schema } from "effect";

export class NotFound extends Data.TaggedError("NotFound")<{ readonly id: string }> {}

export class Point extends Data.Class<{ readonly x: number }> {}

export class User extends Schema.Class<User>("User")({ name: Schema.String }) {}

export class BadInput extends Schema.TaggedError<BadInput>()("BadInput", {
  reason: Schema.String,
}) {}

export class Db extends Context.Tag("Db")<Db, { readonly query: () => number }>() {}

export interface Named {
  readonly name: string;
}
export interface Aged extends Named {
  readonly age: number;
}
