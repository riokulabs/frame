// A run in a process of its own. When the test says so, the process is gone, without a word to anybody.
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { expandWithin } from "../../src/run/run.ts";

type Said = { readonly database: DatabaseOptions; readonly password: string; readonly history: History } | "vanish";

process.on("message", async (said: Said) => {
  if (said === "vanish") {
    process.exit(0);
  }
  const { database, password, history } = said;
  const options = { database: { ...database, password: { reveal: () => password } }, history };
  // Its step still waits on the server when the process is gone.
  await expandWithin(options, { ...usualWaits, lockMs: 60_000 });
});
