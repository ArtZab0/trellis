import { definePlugin, defineRule } from "@oxlint/plugins";

/** A tiny test plugin for the oxlint engine: flags every identifier named `foo`. */
const noFoo = defineRule({
  meta: { messages: { foo: "no foo" } },
  create(context) {
    return {
      Identifier(node) {
        if (node.name === "foo") context.report({ node, messageId: "foo" });
      },
    };
  },
});

export default definePlugin({ meta: { name: "probe" }, rules: { "no-foo": noFoo } });
