// `start`: runs the app until somebody stops it (RFC 26 rule 1, RFC 47 rule 1). The same command in development and on a server.
import { join } from "node:path";
import { readApp, readCore } from "@unpublished/kernel";
import { runApp } from "@unpublished/runtime";
import { fixOf } from "../answer.ts";
import type { Command } from "../options.ts";
import { runInWindow } from "../window/window.ts";

export const start: Command<never> = {
  name: "start",
  about: [
    "Start the app, and run it until it is stopped",
    "It runs the code of the app and its plugins, and sends the password of the database to the host that the app names. So start only an app that you trust. It never changes a table.",
  ],
  options: {},
  goesOn: true,
  /** Both write what there is to say, and end the process. */
  run: async ({ folder }) => {
    const name = await nameInDevelopment(folder);
    return name === undefined ? runApp(folder, { fixOf }) : runInWindow(folder, name);
  },
  inWords: () => [],
};

/** The name of an app that runs in development (RFC 54 rule 1). What cannot be read here, `runApp` says. */
async function nameInDevelopment(folder: string): Promise<string | undefined> {
  const read = await readApp(folder);
  if (!read.ok) {
    return undefined;
  }
  const { app, settings = {} } = read.app.config;
  const core = await readCore({ settings, envFile: join(folder, ".env") }, process.env);
  return core.ok && core.mode.mode === "development" ? app : undefined;
}
