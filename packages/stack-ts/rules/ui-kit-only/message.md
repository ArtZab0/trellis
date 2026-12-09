Do not write JSX intrinsic elements (`<div>`, `<button>`, `<svg>`, `<svg:rect>`): every lowercase tag is banned. Components come from the Trellis UI kit. Fragments (`<>...</>`, `<Fragment>`) are allowed.

Why: One UI kit keeps markup, accessibility and visual diffs consistent and reviewable. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: replace the tag with the matching UI kit component, for example `<Stack>`, `<Button>` or `<Icon>`. If none exists, add it to the UI kit rather than using a raw element here.
