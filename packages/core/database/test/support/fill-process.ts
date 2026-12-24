// A run in a process of its own, that is gone when its second batch is filled, without a word to anybody.
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { expand } from "../../src/run/run.ts";
import { fillingIn } from "./filling.ts";

interface Said {
  readonly database: DatabaseOptions;
  readonly password: string;
  readonly history: History;
  readonly columns: Readonly<Record<string, string>>;
}

process.on("message", async ({ database, password, history, columns }: Said) => {
  const options = { ...database, password: { reveal: () => password } };
  const { work, given } = fillingIn(options, columns, async (calls) => {
    if (calls === 2) {
      process.send?.(given, () => process.exit(0));
      await new Promise(() => {});
    }
  });
  await expand({ database: options, history, work });
});
