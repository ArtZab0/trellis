import { Context, Data, Effect, Schema } from "effect";

export class NotFound extends Data.TaggedError("NotFound")<{ readonly id: string }> {}

export class Plain extends Data.TaggedError("Plain") {}

export class Point extends Data.Class<{ readonly x: number }> {}

export class User extends Schema.Class<User>("User")({ name: Schema.String }) {}

export class BadInput extends Schema.TaggedError<BadInput>()("BadInput", {
  reason: Schema.String,
}) {}

export class Db extends Context.Tag("Db")<Db, { readonly query: () => number }>() {}

export class Clock2 extends Context.GenericTag<Clock2, number>("Clock2") {}

export class Svc extends Effect.Service<Svc>()("Svc", { succeed: { n: 1 } }) {}

export const Anon = class extends Data.TaggedError("Anon") {};

export interface Named {
  readonly name: string;
}
export interface Aged extends Named {
  readonly age: number;
}
