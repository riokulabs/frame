// `types`: writes the names of the collections for TypeScript, and nothing else (RFC 26 rule 1, RFC 46).
import { writeTypes } from "@unpublished/runtime";
import { failed } from "../answer.ts";
import type { Command } from "../options.ts";

export const types: Command<{ written: boolean }> = {
  name: "types",
  about: [
    "Write the names of the collections for TypeScript, to .types",
    "For a build server, before it compiles the app: resolve, migrate plan and a start in development write them too.",
    "It runs no code of the app or a plugin, reads nothing from outside, and connects to nothing.",
  ],
  options: {},
  async run({ folder }) {
    const outcome = await writeTypes(folder);
    return outcome.ok ? { ok: true, result: { ...outcome.value }, problems: [] } : failed(outcome.problems);
  },
  inWords: ({ written }) => [
    written
      ? "The names of the collections are in .types/app.d.ts, for TypeScript."
      : "The names of the collections were right already. Nothing has changed.",
  ],
};
