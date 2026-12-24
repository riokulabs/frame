// A search for which capital letters and accents do not count (RFC 28 rules 18 and 26, RFC 27 rules 12 and 13).
import assert from "node:assert/strict";
import { test } from "node:test";
import { tablesOf } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, birch, desk, idOf, member, model, numbersOf, reads, readsOf } from "./support/desk.ts";

const isLike = (value: string) => ({ field: "title", op: "ieq", value });

test(`${engine}: S-022: (S) a search finds "M\u00fcller" for "muller", but none that is hidden or of another workspace`, async (t) => {
  const { database, find, saveIn } = await desk(t, { agent: [reads(["title"], "red")] });
  const built = tablesOf(engine, model);
  const folds = built.ok ? built.tables.find((one) => one.folds && one.collection.id === "col_ticket") : undefined;
  assert.ok(folds);
  const save = async (workspace: string, number: number, title: string, team: string) => {
    await saveIn(workspace, [[number, { title, team }]]);
    const row = { workspace_id: workspace, id: idOf(number), title: "muller", team, secret: null };
    await database.transaction(workspace, ({ run, build }) => run(build.insertInto(folds.name).values(row)));
  };
  await save(acme, 1, "M\u00fcller", "red");
  await save(acme, 2, "M\u00fcller", "blue");
  await save(birch, 3, "M\u00fcller", "red");
  const found = await find([member("agent")], { where: isLike("muller"), select: ["title"] });
  // The record has its text as it was written (rule 27).
  assert.deepEqual(found, { records: [{ id: idOf(1), version: 1, title: "M\u00fcller" }], more: false });
  for (const where of [{ not: isLike("other") }, { field: "title", op: "icontains", value: "ULL" }]) {
    assert.deepEqual(numbersOf((await find([member("agent")], { where })).records), [1]);
  }
});

test(`${engine}: RFC 27 rule 13: (S) a field that is hidden on some records is refused, as it is for eq`, async (t) => {
  const { find } = await desk(t, {
    tom: [reads(["title"], "red"), reads(["team"]), readsOf("customer", ["name"])],
  });
  for (const op of ["eq", "ieq", "icontains", "istartsWith"]) {
    for (const where of [{ field: "title", op, value: "a" }, { not: { field: "title", op, value: "a" } }]) {
      await assert.rejects(find([member("tom")], { where }), { code: "access.field_not_readable", fields: ["title"] });
    }
  }
});
