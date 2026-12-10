export {
  type Diff,
  DiffError,
  type DiffFile,
  DiffSource,
  type DiffSourceShape,
  type Revisions,
  type DiffChange,
} from "./diff.js";

export { type GateRun, runGate, stagesRan } from "./run.js";

export { maxFindings, maxWhat, rerunCommand, stripControl } from "./shape.js";

export type {
  GateServices,
  Stage,
  StageContext,
  StageFail,
  StageResult,
  StageSummary,
} from "./stage.js";

export { type StaticOptions, staticStage } from "./stages/static.js";

export { type StackRulesOptions, stackRulesStage } from "./stages/stack-rules.js";

export { parseDepcruise, parseEslint, parseTsc } from "./stages/static-parse.js";

export { type ClassifyOptions, classifyStage } from "./stages/classify.js";

export { buildStage, parseBuildTsc, supportedBuildScript } from "./stages/build.js";

export { type OriginSource, parseVitest, unitStage } from "./stages/unit.js";

export { unmeasured, unmeasuredDigest } from "./unmeasured.js";

export {
  isPinnedTool,
  type PinnedTool,
  pinnedTools,
  runTool,
  type Scripted,
  scriptedToolRunner,
  tempDirToken,
  ToolError,
  type ToolErrorKind,
  type ToolRequest,
  type ToolResult,
  ToolRunner,
  type ToolRunnerShape,
} from "./tool-runner.js";
