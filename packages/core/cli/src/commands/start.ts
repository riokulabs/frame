// `start`: runs the app until somebody stops it (RFC 26 rule 1, RFC 47 rule 1). The same command in development and on a server.
import { runApp } from "@unpublished/runtime";
import { fixOf } from "../answer.ts";
import type { Command } from "../options.ts";

export const start: Command<never> = {
  name: "start",
  about: [
    "Start the app, and run it until it is stopped",
    "It runs the code of the app and its plugins, so start only an app that you trust. It never changes a table.",
  ],
  options: {},
  goesOn: true,
  /** `runApp` writes what there is to say, and ends the process. */
  run: ({ folder }) => runApp(folder, { fixOf }),
  inWords: () => [],
};
