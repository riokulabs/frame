// What somebody hears when a question fails that was written for the roles of last time.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, DatabaseError, tablesOf } from "@unpublished/database";
import { makeFinder } from "../../src/find/find.ts";
import { access, acme, anaId, idOf, model, now as moment } from "../save/support/desk.ts";

const member = (role: string) => ({ kind: "member", member: anaId, roles: [role] }) as const;
const failed = (code: string) => new DatabaseError(code as DatabaseError["code"], "It failed.");
const [before, now] = [member("tasker"), member("tasker-in-north")];
const page = { records: [], more: false };
const built = tablesOf("postgres", model);
const tables = built.ok ? built.tables : assert.fail("The model has no tables.");

/** What the database gives one after the other, what is heard then, and whether the roles are forgotten. */
const cases: Readonly<Record<string, readonly [gives: readonly unknown[], heard: unknown, isForgotten: boolean]>> = {
  busy: [[failed("database.busy")], "system.busy", false],
  "a locked table, perhaps one of the old roles": [[failed("database.conflict")], "system.busy", true],
  "a server that is gone": [[failed("database.unavailable")], "workspace.unavailable", true],
  "too slow, with the same roles": [[failed("database.too_slow"), [before]], "data.query_too_slow", false],
  "too slow, with other roles": [[failed("database.too_slow"), [now], page], page, true],
  "too slow, and nobody can say who": [
    [failed("database.too_slow"), failed("database.unavailable")],
    "workspace.unavailable",
    true,
  ],
};
for (const [what, [gives, heard, isForgotten]] of Object.entries(cases)) {
  test(`(S) roles that somebody has lost give no answer, and nobody waits twice: ${what}`, async () => {
    const left = [...gives];
    const read = async () => {
      const next = left.shift();
      if (next instanceof Error) {
        throw next;
      }
      return next;
    };
    let wasForgotten = false;
    const asker = { kind: "token", token: idOf(7), member: anaId, scope: "read" } as const;
    const guess = {
      ...{ asker, principal: before },
      forget() {
        wasForgotten = true;
      },
    };
    const { find } = makeFinder({ model, tables, access });
    const answer = find(
      { engine: "postgres", read } as unknown as Database,
      acme,
      { from: "task", limit: 5 },
      {
        ...{ asker, guess, bearers: async () => [now], now: moment, zone: "UTC" },
      },
    );
    assert.deepEqual(await answer.catch(({ code }) => code), heard);
    assert.deepEqual([left.length, wasForgotten], [0, isForgotten]);
  });
}
