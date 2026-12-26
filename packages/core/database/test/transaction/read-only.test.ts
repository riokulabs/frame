// A server that allows only reading (RFC 16 rule 20), made up here from what each server says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { callsOf, DatabaseError } from "../../src/transaction/transaction.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";

test("RFC 16 rules 15 and 20: a server that allows only reading, and a read that tries to write", async () => {
  // What a standby of PostgreSQL says, PostgreSQL in a transaction that only reads, and MariaDB with `read_only`.
  for (const [engine, code] of [
    ["postgres", "0A000"],
    ["postgres", "25006"],
    ["mariadb", 1290],
  ] as const) {
    const connection = {
      async query(text: string) {
        if (/^BEGIN|^START/.test(text)) {
          throw new DatabaseError("database.failed", "The database refused a statement.", { code });
        }
        return { rows: [], columns: [], types: [], count: 0 };
      },
      ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
    };
    const calls = callsOf(engine, { use: (run) => run(connection), close: async () => {} });
    const heard = (expected: string) => (error: DatabaseError) => error.code === expected && error.cause?.code === code;
    await assert.rejects(
      calls.transaction(acme, async () => {}),
      (error: DatabaseError) => heard("database.unavailable")(error) && error.takesNoChanges === true,
    );
    await assert.rejects(
      calls.read(acme, async () => {}),
      heard("database.failed"),
    );
  }
});

test("RFC 16 rule 20: a statement that PostgreSQL does not support is no server that allows only reading", async () => {
  const connection = {
    async query(text: string) {
      if (text.startsWith("select")) {
        throw new DatabaseError("database.failed", "The database refused a statement.", { code: "0A000" });
      }
      return { rows: [], columns: [], types: [], count: 0 };
    },
    ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
  };
  const calls = callsOf("postgres", { use: (run) => run(connection), close: async () => {} });
  const asked = calls.transaction(acme, ({ build, rows }) =>
    rows(build.selectFrom("ticket").select("id").where("workspace_id", "=", acme), { id: "integer" }),
  );
  await assert.rejects(asked, { code: "database.failed" });
});
