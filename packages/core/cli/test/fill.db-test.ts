// `migrate expand` on records that are there: the real program gives them the fill values (RFC 19 rules 31 to 35).
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { openDatabase, type Shape, stored } from "@unpublished/database";
import { addressOf, appAfter, engine, files, line, setup } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";

const id = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const [acme, birch] = [id(1), id(2)];
const customer = files["schema/customer.json"];
const state = {
  ...{ id: "fld_status", name: "status", type: "state", initial: "open", transitions: [] },
  states: [{ id: "st_open", name: "open", category: "new" }],
};
const [level, note] = ["level", "note"].map((name) => ({ id: `fld_${name}`, name, type: "string" }));

/** 600 customers in Acme and 2 in Birch, one of which has a level, and two migrations that no database has yet. */
async function oldCustomers(t: TestContext) {
  const { app, name } = await appAfter(t, "resolve");
  // Whoever loads it hears of it: no code of a plugin runs while records are filled.
  writeFileSync(join(app, "node_modules/survey/index.js"), 'throw new Error("loaded");');
  const migrate = async (fields: readonly unknown[], slug: string, answers: object = {}) => {
    writeFileSync(join(app, "schema/customer.json"), JSON.stringify({ ...customer, fields }));
    writeFileSync(join(app, "answers.json"), JSON.stringify(answers));
    const planned = await runBeside(app, ["migrate", "plan", "--answers=answers.json"]);
    assert.equal(planned.status, 0, planned.stdout);
    const finished = await runBeside(app, ["migrate", "finish", `--name=${slug}`]);
    assert.equal(finished.status, 0, finished.stdout);
    rmSync(join(app, "answers.json"));
  };
  const expand = (variables = addressOf(name)) => runBeside(app, ["migrate", "expand", "--json"], variables);
  await migrate([...customer.fields, level], "first");
  assert.equal((await expand()).status, 0);

  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  const add = (workspace: string, ids: readonly number[], own: object = {}) =>
    database.transaction(workspace, ({ build, run }) => {
      const at = stored("datetime", "2026-12-01T00:00:00Z");
      const rows = ids.map((number) => ({
        ...{ workspace_id: workspace, id: id(number), version: 1, edit_version: 1, created_at: at, updated_at: at },
        ...{ name: "Kim", level: null, ...own },
      }));
      return run(build.insertInto("customer").values(rows));
    });
  await add(
    acme,
    Array.from({ length: 600 }, (_, index) => 1000 + index),
  );
  await add(birch, [1000]);
  await add(birch, [1001], { level: "Gold" });

  const collection = { owner: "app", id: "col_customer" };
  const fill = [{ collection, field: { owner: "app", id: "fld_level" }, value: "Élan" }];
  await migrate([...customer.fields, { ...level, required: true }, state], "fill", { fill });
  await migrate([...customer.fields, { ...level, required: true }, state, note], "note");

  const all = async <const S extends Shape>(workspace: string, table: string, shape: S) =>
    database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom(table).select(Object.keys(shape)).where("workspace_id", "=", workspace), shape),
    );
  /** How many customers of a workspace look like this. */
  const customers = async (workspace: string) => {
    const shape = { level: "text", status: "text", version: "integer", edit_version: "integer" } as const;
    const seen = (await all(workspace, "customer", shape)).map((row) => Object.values(row).join(" "));
    return Object.fromEntries([...Map.groupBy(seen, (row) => row)].map(([row, some]) => [row, some.length]));
  };
  return { name, expand, database, all, customers };
}
const doneIn = ({ stdout, stderr }: { stdout: string; stderr: string }) => {
  assert.equal(stderr, "");
  const { result, problems } = JSON.parse(stdout);
  assert.deepEqual(problems, []);
  return result.done.map((file: string) => file.replace(/^.*?-(\w+)\.json$/, "$1"));
};

test(`${engine}: each old record of each workspace gets the values, and a second run changes nothing`, async (t) => {
  const { expand, all, customers } = await oldCustomers(t);
  assert.deepEqual(doneIn(await expand()), ["fill", "note"]);
  const seen = async () => [await customers(acme), await customers(birch)];
  // The level that was there stays, and its record gets only the state.
  const expected = [{ "Élan st_open 3 1": 600 }, { "Élan st_open 3 1": 1, "Gold st_open 2 1": 1 }];
  assert.deepEqual(await seen(), expected);
  const commits = () => all(acme, "sys_commit", { id: "id", cause: "text", member: "id" });
  const written = await commits();
  assert.deepEqual(
    written.map(({ cause, member }) => [cause, member]),
    [
      ["migration", null],
      ["migration", null],
    ],
  );
  assert.deepEqual(doneIn(await expand()), []);
  assert.deepEqual([await seen(), await commits()], [expected, written]);
});

test(`${engine}: a record that the older release changes meanwhile keeps its change`, async (t) => {
  const { name, expand, database, customers } = await oldCustomers(t);
  let changed: Promise<number> | undefined;
  const { port } = await line(t, async (sent) => {
    if (/FOR (?:NO KEY )?UPDATE/iu.test(sent) && sent.includes("customer")) {
      changed ??= database.transaction(acme, ({ build, run }) =>
        run(
          build
            .updateTable("customer")
            .set({ level: "Silver", version: 2, edit_version: 2 })
            .where("workspace_id", "=", acme)
            .where("id", "=", id(1000)),
        ),
      );
      await changed;
    }
  });
  assert.deepEqual(doneIn(await expand(addressOf(name, port))), ["fill", "note"]);
  assert.equal(await changed, 1);
  assert.deepEqual(await customers(acme), { "Silver st_open 3 2": 1, "Élan st_open 3 1": 599 });
});

test(`${engine}: a run that loses its connection in a batch leaves no half, and the next one goes on`, async (t) => {
  const { name, expand, all, customers } = await oldCustomers(t);
  let isLost = false;
  const { port } = await line(t, (sent, _, cutThis) => {
    if (!isLost && /INSERT INTO .sys_change.? /iu.test(sent)) {
      isLost = true;
      cutThis();
    }
  });
  const { status, stdout } = await expand(addressOf(name, port));
  assert.deepEqual([status, isLost], [1, true], stdout);
  assert.deepEqual(await all(acme, "sys_commit", { id: "id" }), []);
  assert.deepEqual(await customers(acme), { "  1 1": 600 }); // Neither a level nor a state.
  assert.deepEqual(doneIn(await expand()), ["fill", "note"]);
  assert.deepEqual(await customers(acme), { "Élan st_open 3 1": 600 });
});
