import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connection } from "../../src/connect/connect.ts";
import { hasProgramBetween, numbersSeen } from "../../src/run/program-between.ts";
import { unavailable } from "../../src/transaction/transaction.ts";

/** A connection that opened as `openedAs`, and that the server calls `now`. */
const connectionWith = (openedAs: number | undefined, now: unknown): Connection => ({
  query: async () => {
    if (now === undefined) {
      throw unavailable();
    }
    return { rows: [{ number: now }], columns: ["number"], types: [undefined], count: 1 };
  },
  openedAs: async () => openedAs,
  finish: async () => true,
  isAsFound: async () => true,
  ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
});

test("a number that differs shows a program in between, but not one that only did not fit into 4 bytes", async () => {
  for (const [openedAs, now, expected] of [
    [71, 71, false],
    [71, 72, true],
    [-5, 71, true], // PgBouncer gives any 4 bytes.
    [7, "4294967303", false], // 7 more than 4 bytes can hold, as MariaDB says it after so many connections.
    [7, 4294967303n, false],
    [undefined, 71, false],
    [71, undefined, false], // The server does not answer this question.
  ] as const) {
    const pool = { use: <T>(run: (connection: Connection) => Promise<T>) => run(connectionWith(openedAs, now)) };
    assert.equal(await hasProgramBetween(pool, "mariadb"), expected, `${openedAs} and ${now}`);
  }
});

test("(S) each connection of a run has a number of its own, and keeps it", () => {
  const { isSame } = numbersSeen();
  const [one, other] = [connectionWith(1, 1), connectionWith(2, 2)];
  assert.deepEqual([isSame(one, 1), isSame(other, 2), isSame(one, 1), isSame(one, 2)], [true, true, true, false]);
});
