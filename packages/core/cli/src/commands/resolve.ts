// `resolve`: chooses the plugins of an app and writes its lock file (RFC 26 rule 1, RFC 15).
import { lockApp } from "@unpublished/kernel";
import { failed } from "../answer.ts";
import type { Command } from "../options.ts";

export const resolve: Command<{ written: boolean; differences: string[] }> = {
  name: "resolve",
  about: [
    "Choose the plugins of the app, and write its lock file",
    "Run it in the folder of the app. It runs no code of the app or a plugin, and connects to nothing.",
  ],
  options: {},
  async run({ folder }) {
    const outcome = await lockApp(folder);
    if (!outcome.ok) {
      return failed(outcome.problems);
    }
    const { written, differences } = outcome;
    return { ok: true, result: { written, differences: differences.map(({ text }) => text) }, problems: [] };
  },
  inWords: ({ written, differences }) => [
    written ? "The app is locked. Commit plugins.lock.json." : "The app was locked already. Nothing has changed.",
    ...differences,
  ],
};
