// The program with a command that asks and one that goes on, until there are real ones.
import { main } from "../../src/main.ts";
import type { Command } from "../../src/options.ts";

const greet: Command<{ name: string }> = {
  name: "greet",
  about: ["Greet somebody"],
  options: { name: { type: "string", needed: true, help: "The name" } },
  run: async ({ options }) => ({ ok: true, result: { name: String(options.name) }, problems: [] }),
  inWords: ({ name }) => [`Hello ${name}.`],
};
const watch: Command<null> = {
  name: "watch",
  about: ["Watch the app until somebody stops it"],
  options: {},
  goesOn: true,
  run: async () => ({ ok: true, result: null, problems: [] }),
  inWords: () => [],
};
const finish: Command<{ typed: string }> = {
  name: "finish",
  about: ["Ask for a name that somebody has to write themselves"],
  options: {},
  run: async ({ typed }) => ({ ok: true, result: { typed: await typed("The database: ") }, problems: [] }),
  inWords: ({ typed }) => [`Typed "${typed}".`],
};
process.exitCode = await main(process.argv.slice(2), [greet, watch, finish]);
