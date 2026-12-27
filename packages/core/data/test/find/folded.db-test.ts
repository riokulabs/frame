// A search for which capital letters and accents do not count (RFC 28 rules 18 and 26, RFC 27 rules 12 and 13).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { tablesOf } from "@unpublished/database";
import { engine, onceOf } from "../support/database.ts";
import { acme, birch, desk, idOf, member, model, numbersOf, reads, readsOf } from "./support/desk.ts";

const once = onceOf(test);

const isLike = (value: string) => ({ field: "title", op: "ieq", value });
/** Beside `icontains`, something has to narrow the list (RFC 27 rule 41). */
const among = (...numbers: number[]) => ({ field: "id", op: "in", value: numbers.map(idOf) });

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
  const contains = { and: [among(1, 2, 3), { field: "title", op: "icontains", value: "ULL" }] };
  for (const where of [{ not: isLike("other") }, contains]) {
    assert.deepEqual(numbersOf((await find([member("agent")], { where })).records), [1]);
  }
});

once(`${engine}: RFC 27 rule 13: (S) a field that is hidden on some records is refused, as it is for eq`, async (t) => {
  const { find } = await desk(t, {
    tom: [reads(["title"], "red"), reads(["team"]), readsOf("customer", ["name"])],
  });
  for (const op of ["eq", "ieq", "icontains", "istartsWith"]) {
    for (const one of [{ field: "title", op, value: "a" }, { not: { field: "title", op, value: "a" } }]) {
      const where = { and: [among(1), one] };
      await assert.rejects(find([member("tom")], { where }), {
        code: "access.field_not_readable",
        fields: ["title"],
      });
    }
  }
});

const anywhere = { field: "name", op: "icontains", value: "mul" };
const isKeptBySuch = {
  from: "customer",
  where: { and: [among(11, 12, 13, 14), { relation: "keeper", some: anywhere }] },
};

/** M\u00fcller is member 1 here, Mulder is 2, and Tom is 3. In the other workspace, M\u00fcller is 4. Each keeps one customer. */
async function withMembers(t: TestContext, roles: Parameters<typeof desk>[1]) {
  const { database, find, saveIn } = await desk(t, roles);
  const built = tablesOf(engine, model);
  const folds = built.ok ? built.tables.find((one) => one.folds && one.collection.id === "col_member") : undefined;
  assert.ok(folds);
  const save = async (workspace: string, number: number, name: string, folded: string) => {
    await saveIn(workspace, [[number, { name, kind: "person", state: "active" }]], "sys_member");
    const row = { workspace_id: workspace, id: idOf(number), name: folded };
    await database.transaction(workspace, ({ run, build }) => run(build.insertInto(folds.name).values(row)));
    await saveIn(workspace, [[number + 10, { name: "Kept", keeper_id: idOf(number) }]], "customer");
  };
  await save(acme, 1, "M\u00fcller", "muller");
  await save(acme, 2, "Mulder", "mulder");
  await save(acme, 3, "Tom", "tom");
  await save(birch, 4, "M\u00fcller", "muller");
  return async (role: string, question: object, workspace = acme) =>
    numbersOf((await find([member(role)], question, { workspace })).records).sort((a, b) => a - b);
}

test(`${engine}: RFC 50: (S) "mul" finds the members M\u00fcller and Mulder, and only those of the own workspace`, async (t) => {
  const ask = await withMembers(t, { agent: [readsOf("core.member", ["name"]), readsOf("customer", ["keeper"])] });
  assert.deepEqual(await ask("agent", { from: "core.member", where: anywhere }), [1, 2]);
  assert.deepEqual(await ask("agent", { from: "core.member", where: anywhere }, birch), [4]);
  const isMuller = { field: "name", op: "ieq", value: "MULLER" };
  assert.deepEqual(await ask("agent", { from: "core.member", where: isMuller }), [1]);
  assert.deepEqual(await ask("agent", { from: "core.member", where: { not: anywhere } }), [3]);
  assert.deepEqual(await ask("agent", isKeptBySuch), [11, 12]);
  assert.deepEqual(await ask("agent", isKeptBySuch, birch), [14]);
});

once(`${engine}: RFC 50: (S) a search does not tell the name of a member that is hidden`, async (t) => {
  const isFirst = (record: { id?: { eq(value: string): unknown } }) => record.id?.eq(idOf(1));
  const customers = readsOf("customer", ["keeper"]);
  const ask = await withMembers(t, {
    "without-names": [readsOf("core.member", []), customers],
    "one-name": [readsOf("core.member", []), readsOf("core.member", ["name"], isFirst), customers],
    "one-member": [readsOf("core.member", ["name"], isFirst), customers],
  });
  for (const role of ["without-names", "one-name"]) {
    for (const op of ["ieq", "icontains", "istartsWith"]) {
      const where = { field: "name", op, value: "mulder" };
      for (const [name, question] of [
        ["name", { from: "core.member", where }],
        ["name", { from: "core.member", where: { not: where } }],
        ["keeper.name", { from: "customer", where: { and: [among(11, 12), { relation: "keeper", some: where }] } }],
      ] as const) {
        const asking = ask(role, question);
        await assert.rejects(asking, { code: "access.field_not_readable", fields: [name] }, `${role} ${op}`);
      }
    }
  }
  // Who may see one member finds that one, and nothing says that Mulder is there.
  assert.deepEqual(await ask("one-member", { from: "core.member", where: anywhere }), [1]);
  assert.deepEqual(await ask("one-member", { from: "core.member", where: { not: anywhere } }), []);
  assert.deepEqual(await ask("one-member", isKeptBySuch), [11]);
});
