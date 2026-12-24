// The program with a command that throws what holds a password.
import { main } from "../../src/main.ts";
import type { Command } from "../../src/options.ts";

const fail: Command<null> = {
  name: "fail",
  about: ["Throw an error"],
  options: {},
  run: async () => {
    throw Object.assign(new RangeError("hunter2"), { code: "hunter2", cause: "hunter2" });
  },
  inWords: () => [],
};
process.exitCode = await main(process.argv.slice(2), [fail]);
