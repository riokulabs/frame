// Runs a command that uses the database, and sends its trace if the app has an address for traces.
import { join } from "node:path";
import { readApp, readCore } from "@unpublished/kernel";
import { runTraced } from "@unpublished/runtime";
import type { CliAnswer } from "./answer.ts";
import type { Command, CommandCall } from "./options.ts";

export async function runCommand(command: Command, call: CommandCall): Promise<CliAnswer> {
  const run = () => command.run(call);
  if (!command.usesDatabase) {
    return run();
  }
  const { folder, warn } = call;
  const read = await readApp(folder);
  if (!read.ok) {
    return run(); // It says itself what is wrong.
  }
  const { config } = read.app;
  const { settings = {} } = config;
  const core = await readCore({ settings, envFile: join(folder, ".env") }, process.env);
  return core.ok
    ? runTraced({ name: command.name, folder, config, ...core }, run, ({ problems: [first] }) => first?.code, warn)
    : run();
}
