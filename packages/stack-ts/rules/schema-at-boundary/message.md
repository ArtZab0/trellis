Do not use `JSON.parse` (calls, aliases, destructuring or `globalThis.JSON.parse`) outside `src/live/`.

Why: Untyped input is decoded with Effect Schema at the boundary, so the rest of the code trusts its types. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: decode the text with `Schema.decodeUnknownEffect(Schema.fromJsonString(S))`, or parse in `src/live/`.
