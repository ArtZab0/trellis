export { type Argv, type Flags, parseArgv } from "./args.js";

export { commands } from "./commands.js";

export { initCommand } from "./commands/init.js";

export {
  type Command,
  ConfigError,
  type Context,
  type GateFacts,
  type GateWiring,
  defineCommand,
  type Output,
  type Report,
  runCli,
  UsageError,
} from "./registry.js";

export {
  HostLookup,
  type HostLookupShape,
  parseRemote,
  type RepoRef,
  resolveRepo,
  resolveToken,
} from "./github-access.js";
