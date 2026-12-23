import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "../../src/connect/connect.ts";
import { callsOf } from "../../src/transaction/transaction.ts";

const id = "019b0000-0000-7000-8000-00000000000a";

test("RFC 16 rule 10: without the ID of a workspace nothing runs, and no connection is taken", async () => {
  let taken = 0;
  const pool: Pool = {
    async use() {
      taken += 1;
      throw new Error("a connection was taken");
    },
    async close() {},
  };
  const wrong = [
    ...[undefined, null, "", " ", 7, [id], { toString: () => id }, new String(id)],
    id.toUpperCase(),
    ` ${id}`,
    `${id}\n`,
    "' OR 1 = 1 --",
  ];
  for (const engine of ["postgres", "mariadb"] as const) {
    const calls = callsOf(engine, pool);
    for (const value of wrong) {
      for (const call of [calls.read, calls.transaction]) {
        await assert.rejects(
          call(value as string, async () => assert.fail("the function ran")),
          {
            ...{ name: "DatabaseError", code: "workspace.missing" },
            message: "No workspace was named, or not by its ID. Run this code for a request, a job or an event.",
          },
        );
      }
    }
  }
  assert.equal(taken, 0);
});
