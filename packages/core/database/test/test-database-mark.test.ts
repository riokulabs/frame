// Which marks of a test process are refused (RFC 33 rule 5). It needs no database: nothing is sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseOptions } from "../src/connect/connect.ts";
import { makeTestDatabase, removeTestDatabasesOf } from "../src/test-database.ts";

/** Whoever asks for the address wants to connect. */
const options: DatabaseOptions = {
  ...{ engine: "postgres", port: 1, user: "tests", name: "tests", tls: false },
  get host(): string {
    return assert.fail("It tried to connect.");
  },
};

test("(S) RFC 33 rule 5: a mark that is not 8 digits is refused before anything is sent", async () => {
  for (const mark of ["", "0a1b2c3", "0a1b2c3d4", "0A1B2C3D", "0a1b2c3%", "%", "0a1b2c3_", "0a1b2c3'", "0a1b2c3d\n"]) {
    const refusal = {
      name: "TypeError",
      message: "The mark of a test process has to be 8 digits from 0 to 9 and a to f.",
    };
    await assert.rejects(removeTestDatabasesOf(options, mark), refusal, JSON.stringify(mark));
    await assert.rejects(makeTestDatabase(options, [], mark), refusal, JSON.stringify(mark));
  }
});
