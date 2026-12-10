const allowed = {
  schema: [],
  core: ["schema"],
  rules: ["schema", "core"],
  spec: ["schema", "core"],
  dst: ["schema", "core"],
  features: ["schema", "core"],
  evidence: ["schema", "core"],
  certificate: ["schema", "core"],
  ledger: ["schema", "core"],
  diff: ["schema", "core"],
  "stack-ts": ["schema", "core", "rules"],
  drive: ["schema", "core", "features", "diff"],
};
const analysis = Object.keys(allowed);
allowed.gate = analysis;
for (const pkg of ["github", "orchestrator", "drift", "evals"]) {
  allowed[pkg] = [...analysis, "gate"];
}
allowed.cli = [...analysis, "gate", "github", "orchestrator", "drift", "evals"];

const others = (pkg) =>
  Object.keys(allowed).filter((p) => p !== pkg && !allowed[pkg].includes(p));

module.exports = {
  forbidden: [
    ...Object.keys(allowed).map((pkg) => ({
      name: `${pkg}-allowed-imports`,
      comment: `packages/${pkg} may import only: ${allowed[pkg].join(", ") || "no internal package"} (docs/ARCHITECTURE.md)`,
      severity: "error",
      from: { path: `^packages/${pkg}/` },
      to: { path: `^packages/(${others(pkg).join("|")})/` },
    })),
    {
      name: "nothing-imports-apps",
      comment: "Nothing imports apps/* (docs/ARCHITECTURE.md)",
      severity: "error",
      from: { pathNot: "^apps/" },
      to: { path: "^apps/" },
    },
    {
      name: "live-imports-only-from-live",
      comment:
        "Another package's live/ code may be imported only from src/live/ or from tests (docs/ARCHITECTURE.md)",
      severity: "error",
      from: {
        path: "^(packages|apps|packs|tooling)/([^/]+)/",
        pathNot: ["/src/live/", "(^|/)test/", "\\.test\\.tsx?$"],
      },
      to: {
        path: ["@trellis/[^/]+/live/", "^packages/[^/]+/(src|dist)/live/"],
        pathNot: "^packages/$2/",
      },
    },
  ],
  options: {
    doNotFollow: { path: "(^|/)(node_modules|dist)/" },
    exclude: { path: "(^|/)fixtures/|^packages/stack-ts/vendor/" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["types", "import", "default"],
      extensions: [".ts", ".d.ts", ".js"],
    },
  },
};
