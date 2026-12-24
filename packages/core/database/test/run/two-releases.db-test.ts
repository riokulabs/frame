// RFC 19 rules 4 to 7: after expanding, the release before and the new one write in turn.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import { expand } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, namesOf, outcomeOf } from "../support/history.ts";
import { recordsOf } from "../support/records.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const loose = { required: false, unique: false } as const;
const link = (id: string, name: string, target: Ref): Field => ({
  ...{ ...app(id), name, type: "relation", target, global: false, onDelete: "restrict", ...loose },
});
const text = (id: string, name: string, rest = {}): Field => ({
  ...{ ...app(id), name, type: "string", max: 100, ...loose },
  ...rest,
});
const flag = (value: string): Field => ({
  ...{ ...app("fld_flag"), name: "flag", type: "enum", options: ["low", "high"], default: value },
  ...{ required: true, unique: false },
});
const team = realCollection(app("col_team"), "team", []);
const subject = text("fld_subject", "subject", { required: true });
const before = [
  team,
  realCollection(app("col_ticket"), "ticket", [
    ...[subject, flag("low"), text("fld_memo", "memo", { required: true })],
    ...[text("fld_code", "code", { unique: true, default: "none" }), link("fld_group", "group", app("col_team"))],
  ]),
  realCollection(app("col_note"), "note", [link("fld_ticket", "ticket", app("col_ticket"))]),
];
const after = [
  team,
  realCollection(app("col_ticket"), "ticket", [subject, flag("high"), link("fld_owner", "owner", app("col_team"))]),
];
const removal = (id: string, field?: string) => ({
  ...{ collection: app(id), ...(field === undefined ? {} : { field: app(field) }), change: "remove" as const },
});
const confirm = [
  ...[removal("col_ticket", "fld_memo"), removal("col_ticket", "fld_code"), removal("col_ticket", "fld_group")],
  removal("col_note"),
];

for (const engine of engines) {
  test(`${engine}: RFC 19 rules 4 to 7: the old and the new release write in turn after expanding`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [before, {}], [after, {}, { confirm }]);
    const [first] = history.finished;
    assert.ok(first);
    assert.deepEqual(await outcomeOf(expand({ database, history: { finished: [first] } })), [first.name]);
    const { add, change, remove, all } = recordsOf(database);
    for (const number of [1, 2]) {
      await add("team", acme, number);
    }
    const old = { memo: "m", group_id: idOf(1), subject: "old" };
    await add("ticket", acme, 1, { ...old, code: "a" });
    await add("note", acme, 1, { ticket_id: idOf(1) });

    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));

    // The new release knows neither `memo` nor `code`. Two of its records have no code, and so not the same one.
    const fresh = { subject: "new", owner_id: idOf(2) };
    await add("ticket", acme, 2, fresh);
    await add("ticket", acme, 3, { ...old, code: "b", flag: "low" });
    await add("ticket", acme, 4, fresh);
    await add("ticket", birch, 1, { subject: "old", memo: "m", code: "a", flag: "low" });
    // Each changes a record of the other one.
    await change("ticket", acme, 2, { memo: "from the old one", code: "c" });
    await change("ticket", acme, 1, { subject: "from the new one", owner_id: idOf(2) });
    await add("note", acme, 2, { ticket_id: idOf(3) });
    // The new release deletes what only fields and collections point to that it does not know.
    await change("ticket", acme, 3, { group_id: idOf(1) });
    await remove("team", acme, 1);
    await remove("ticket", acme, 3);
    // What both know still holds, and so does what is new.
    await assert.rejects(add("ticket", acme, 5, { ...old, code: "a" }), { code: "database.unique" });
    await assert.rejects(add("ticket", acme, 5, { ...fresh, owner_id: idOf(1) }), { code: "database.reference" });

    await assert.rejects(remove("team", acme, 2), { code: "database.reference" });

    const seen = (await all("ticket")).map((row) => [
      ...[row.workspace_id, row.id, row.subject, row.flag, row.memo, row.code, row.group_id, row.owner_id],
    ]);
    const [one, two] = [idOf(1), idOf(2)];
    assert.deepEqual(seen, [
      [acme, one, "from the new one", "low", "m", "a", one, two],
      [acme, two, "new", "high", "from the old one", "c", null, two],
      [acme, idOf(4), "new", "high", null, null, null, two],
      [birch, one, "old", "low", "m", "a", null, null],
    ]);
    assert.equal((await all("note")).length, 2);
  });
}
