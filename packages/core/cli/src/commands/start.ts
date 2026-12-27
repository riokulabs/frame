// `start`: runs the app until somebody stops it (RFC 26 rule 1, RFC 47 rule 1). The same command in development and on a server.
import { runApp } from "@unpublished/runtime";
import { fixOf } from "../answer.ts";
import { modeIn } from "../mode.ts";
import type { Command } from "../options.ts";
import { nameOfTarget } from "../target.ts";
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
  run: async ({ folder, isPersonThere }) => {
    const read = await modeIn(folder); // What cannot be read here, `runApp` says.
    if (!read.ok || !read.isDevelopment) {
      return runApp(folder, { fixOf });
    }
    return runInWindow(folder, read.app, await nameOfTarget(folder, isPersonThere));
  },
  inWords: () => [],
};
