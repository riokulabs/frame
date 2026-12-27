// RFC 19 rules 12 and 58: a foreign key for a table that holds records.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as } from "node:timers/promises";
import type { Field } from "@unpublished/schema";
import { expand } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { engines } from "../support/empty-database.ts";
import { letLeaseEnd, namesOf, outcomeOf, start } from "../support/history.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, goesAwayAt, tablesOnServer } from "../support/tables-on-server.ts";

const loose = { required: false, unique: false } as const;
const subject: Field = { ...app("fld_subject"), name: "subject", type: "string", max: 100, ...loose };
const owner: Field = {
  ...{ ...app("fld_owner"), name: "owner", type: "relation", target: app("col_team"), global: false },
  ...{ onDelete: "restrict", ...loose },
};
const team = realCollection(app("col_team"), "team", []);
const ticket = (...fields: Field[]) => realCollection(app("col_ticket"), "ticket", fields);

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 12: links that point nowhere or into another workspace leave no key`, async (t) => {
    const { database, history, add, change } = await start(
      t,
      engine,
      [[team, ticket(subject)], {}],
      [[team, ticket(subject, owner)], {}],
    );
    await add("team", acme, 1);
    await add("team", birch, 7);
    for (const number of [1, 2, 3]) {
      await add("ticket", acme, number, { subject: "olga@acme.test" });
    }
    // A run that was killed before the key left the column, and the new release wrote into it.
    const away = await goesAwayAt(t, database, "ADD CONSTRAINT", false);
    await assert.rejects(expand({ database: away, history }), { code: "database.unavailable" });
    const without = await tablesOnServer(database);
    await change("ticket", acme, 1, { owner_id: idOf(1) });
    await change("ticket", acme, 2, { owner_id: idOf(99) });
    await change("ticket", acme, 3, { owner_id: idOf(7) });
    await askServer(database, letLeaseEnd);
    const outcome = await expand({ database, history });
    assert.deepEqual(outcome, {
      ok: false,
      problems: [
        {
          code: "migration.records_left",
          message: "In 2 records of ticket, owner_id points to a record that is not there.",
          where: [2, 3].map((number) => ({ place: `ticket: workspace ${acme}: record ${idOf(number)}` })),
          fix: "Correct these records, and start again.",
        },
      ],
    });
    assert.deepEqual(await tablesOnServer(database), without);
    const journal = JSON.stringify(await askServer(database, "SELECT * FROM sys_migration"), (_, value) =>
      typeof value === "bigint" ? String(value) : value,
    );
    for (const secret of ["olga", birch, idOf(7), idOf(99)]) {
      assert.equal(journal.includes(secret), false, secret);
    }
    await change("ticket", acme, 2, { owner_id: null });
    await change("ticket", acme, 3, { owner_id: null });
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    await assert.rejects(change("ticket", acme, 2, { owner_id: idOf(7) }), { code: "database.reference" });
  });
}
