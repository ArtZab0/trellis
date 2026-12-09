module.exports = {
  forbidden: [
    {
      name: "no-ui-to-data",
      comment: "ui code must not import data code",
      severity: "error",
      from: { path: "^src/ui/" },
      to: { path: "^src/data/" },
    },
  ],
  options: { tsConfig: { fileName: "tsconfig.json" }, doNotFollow: { path: "node_modules" } },
};
