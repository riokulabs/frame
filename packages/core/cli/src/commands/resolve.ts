// `resolve`: chooses the plugins of an app, and writes its lock file and its names for TypeScript (RFC 26 rule 1, RFC 15).
import { warningInWords } from "@unpublished/kernel";
import { lockChecked } from "@unpublished/runtime";
import { failed, type Shown } from "../answer.ts";
import { writeNames } from "../names-for-typescript.ts";
import type { Command } from "../options.ts";

export const resolve: Command<{ written: boolean; differences: string[]; warnings: Shown[] }> = {
  name: "resolve",
  about: [
    "Choose the plugins of the app, and write its lock file",
    "It also writes the names of the collections for TypeScript, to .types.",
    "It runs no code of the app or a plugin, and connects to nothing.",
  ],
  options: {},
  async run({ folder }) {
    const outcome = await lockChecked(folder);
    if (!outcome.ok) {
      return failed(outcome.problems);
    }
    const { written, differences } = outcome.value;
    const warnings = await writeNames(folder);
    return { ok: true, result: { written, differences: differences.map(({ text }) => text), warnings }, problems: [] };
  },
  inWords: ({ written, differences, warnings }) => [
    written ? "The app is locked. Commit plugins.lock.json." : "The app was locked already. Nothing has changed.",
    ...differences,
    ...warnings.map((warning) => warningInWords(warning).trimEnd()),
  ],
};
