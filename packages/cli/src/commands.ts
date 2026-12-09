import { doctorCommand } from "./commands/doctor.js";
import { githubSyncCommand } from "./commands/github-sync.js";
import { initCommand } from "./commands/init.js";
import type { Command } from "./registry.js";

/** Every `trellis` command, in help order. */
export const commands: ReadonlyArray<Command> = [initCommand, doctorCommand, githubSyncCommand];
