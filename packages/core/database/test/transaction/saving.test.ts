import assert from "node:assert/strict";
import { test } from "node:test";
import { callsOf, refused } from "../../src/transaction/transaction.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";

test("RFC 16 rules 21 and 48: a limit that ends the saving does not say that nothing was saved", async () => {
  for (const [engine, code] of [
    ["postgres", "57014"],
    ["mariadb", 1969],
  ] as const) {
    let tries = 0;
    const connection = {
      async query(text: string) {
        if (text === "COMMIT") {
          tries += 1;
          throw refused({ code }, text, undefined);
        }
        return { rows: [], columns: [], types: [], count: 0 };
      },
      ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
    };
    const { transaction } = callsOf(engine, { use: (run) => run(connection), async close() {} });
    const error = await transaction(acme, async () => {}).catch((reason) => reason);
    assert.deepEqual([error.code, error.cause.code, tries], ["database.outcome_unknown", code, 1]);
    assert.doesNotMatch(error.message, /Nothing was saved/);
  }
});
