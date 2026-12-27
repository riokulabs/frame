// `dev`: runs the app while somebody works on it (RFC 55).
import { follow } from "../dev/dev.ts";
import type { Command } from "../options.ts";

export const dev: Command<never> = {
  name: "dev",
  about: [
    "Run the app while you work on it, and start it again after each saved file",
    "Until the new app is ready, the old one answers. If a file has a mistake, it says which, and the old one goes on. It",
    "runs only in development, with a database that runs already, and never changes a table. It runs the code of the app and",
    "its plugins, so use it only with an app that you trust.",
  ],
  options: {},
  goesOn: true,
  run: ({ folder, isPersonThere }) => follow(folder, isPersonThere),
  inWords: () => [],
};
