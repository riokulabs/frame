// A company in an app that serves many: in the list, and beside its records in another database.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type DirectoryRow, openDirectory } from "@unpublished/database";
import { createWorkspace } from "../src/create.ts";
import { makeFinder } from "../src/find.ts";
import { engine, openDesk } from "./support/database.ts";
import { noTimes } from "./support/no-schedules.ts";

/** Two databases: one with the list, one with the records. */
async function openBoth(t: TestContext) {
  const [control, records] = [await openDesk(t), await openDesk(t)];
  const directory = await openDirectory(control.options);
  control.closing.push(directory.close);
  const localRow = (id: string) =>
    records.database.read(id, ({ build, rows }) =>
      rows(build.selectFrom("sys_workspace").select(["state", "epoch"]).where("workspace_id", "=", id), {
        ...{ state: "text", epoch: "integer" },
      }),
    );
  return { directory, database: records.database, localRow };
}
const finderOf = (directory: Awaited<ReturnType<typeof openDirectory>>) =>
  makeFinder({ directory, workspaces: "many", now: () => 0 });
const lost = new Error("The process has ended here.");

test(`${engine}: (S) stopped after each step and begun again, it is the same company, and nobody opens it before the end`, async (t) => {
  const { directory, database, localRow } = await openBoth(t);
  const beside = await createWorkspace(directory, database, "birch", noTimes);
  assert.ok(beside.ok);
  const { add, activate, find } = directory;
  const stops = {
    added: { find, activate, add: async (row: DirectoryRow) => add(row).then(() => Promise.reject(lost)) },
    local: { find, add, activate: () => Promise.reject(lost) },
    active: { find, add, activate: async (id: string) => activate(id).then(() => Promise.reject(lost)) },
  };
  const row = { state: "active", epoch: 1 };
  for (const [name, state, local] of [
    ["added", "provisioning", []],
    ["local", "provisioning", [row]],
    ["active", "active", [row]],
  ] as const) {
    await assert.rejects(createWorkspace(stops[name], database, name, noTimes), lost);
    const begun = (await find({ name })) ?? assert.fail("no row");
    assert.deepEqual([begun.state, await localRow(begun.id)], [state, local]);
    const finder = finderOf(directory);
    const seen = [await finder.find({ name }), await finder.find({ id: begun.id })].map((found) => found?.id);
    const again = await createWorkspace(directory, database, name, noTimes);
    const made = { id: begun.id, name, isolated: false, state: "active" };
    assert.deepEqual(
      [seen, again.ok ? again.workspace : again.code],
      state === "active" ? [[begun.id, begun.id], "workspace.exists"] : [[undefined, undefined], made],
    );
    assert.equal((await finder.find({ name: "birch" }))?.id, beside.workspace.id, "the one beside it goes on");
  }
  for (const { id } of await directory.list()) {
    assert.deepEqual(await localRow(id), [{ state: "active", epoch: 1 }]);
  }
  assert.deepEqual((await directory.list()).map(({ name, state }) => [name, state]).sort(), [
    ["active", "active"],
    ["added", "active"],
    ["birch", "active"],
    ["local", "active"],
  ]);
});

test(`${engine}: (S) ten that make one name at the same moment make one company`, async (t) => {
  const { directory, database } = await openBoth(t);
  const said = await Promise.all(
    Array.from({ length: 10 }, () => createWorkspace(directory, database, "acme", noTimes)),
  );
  const [row, ...others] = await directory.list();
  assert.deepEqual([row?.name, row?.state, others], ["acme", "active", []]);
  assert.ok(said.some(({ ok }) => ok));
  for (const one of said) {
    assert.equal(one.ok ? one.workspace.id : one.code, one.ok ? row?.id : "workspace.exists");
  }
});

test(`${engine}: a wrong name and one that is taken are refused, and nothing is added`, async (t) => {
  const { directory, database } = await openBoth(t);
  const codeOf = async (name: string) => {
    const outcome = await createWorkspace(directory, database, name, noTimes);
    return outcome.ok ? "made" : outcome.code;
  };
  for (const name of ["", "Acme", "1acme", "-acme", "ac me", "acme\n", "a".repeat(64)]) {
    assert.equal(await codeOf(name), "workspace.invalid_name", JSON.stringify(name));
  }
  assert.deepEqual(await directory.list(), []);
  assert.deepEqual(
    [await codeOf("a".repeat(63)), await codeOf("acme"), await codeOf("acme")],
    ["made", "made", "workspace.exists"],
  );
  await directory.add({
    id: "019b0000-0000-7000-8000-0000000000ff",
    name: "far",
    database: "ws_far",
    state: "provisioning",
    epoch: 1,
  });
  assert.equal(await codeOf("far"), "workspace.unavailable");
  assert.equal((await directory.list()).length, 3);
});
