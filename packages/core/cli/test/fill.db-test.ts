// `migrate expand` on records that are there: the real program gives them the fill values (RFC 19 rules 31 to 35).
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  describeCode,
  expand as expandDatabase,
  finishMigration,
  openDatabase,
  planMigration,
  readHistory,
  type Shape,
  stored,
} from "@unpublished/database";
import { expandApp, readModel } from "@unpublished/runtime";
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

const fullName = (required = false) => ({
  id: "fld_full",
  name: "fullName",
  type: "string",
  max: 60,
  required,
  personal: true,
});
const surname = { id: "fld_last", name: "last", type: "text", required: false, personal: true };
const codeWith = (change: string) => `import { changeRecords } from "@unpublished/sdk";
import type { After, Before } from "./next.types.ts";

const customers = changeRecords<Before, After>()("customer", {
  from: ["name", "last"],
  to: ["fullName"],
  change({ name, last }) {
    ${change}
  },
});
const pets = changeRecords<Before, After>()("pet", {
  from: ["name"],
  to: ["tag", "letters"],
  change: ({ name }) => ({ tag: name, letters: name.length }),
});
export default [customers, pets];
`;
const pets = (...fields: readonly object[]) =>
  JSON.stringify({
    ...{ format: 1, id: "col_pet", name: "pet", plural: "pets", scope: "workspace" },
    fields: [{ id: "fld_call", name: "name", type: "text", required: false, personal: false }, ...fields],
  });
const tag = { id: "fld_tag", name: "tag", type: "string", max: 5, required: false, personal: false };
const letters = { id: "fld_letters", name: "letters", type: "integer", required: false, personal: false };

/** Customers with a first and a last name, and a migration whose code makes one name of both. Pets get a short tag. */
async function customersWithCode(t: TestContext, change: string) {
  const { app, name, send } = await appAfter(t, "resolve");
  const works = async (...args: string[]) => {
    const { status, stdout } = await runBeside(app, ["migrate", ...args]);
    assert.equal(status, 0, stdout);
  };
  const withFields = (...fields: readonly object[]) =>
    writeFileSync(
      join(app, "schema/customer.json"),
      JSON.stringify({ ...customer, fields: [...customer.fields, ...fields] }),
    );
  const expand = (variables = addressOf(name)) => runBeside(app, ["migrate", "expand", "--json"], variables);
  // In this process, because each program takes a second to start.
  withFields(surname);
  writeFileSync(join(app, "schema/pet.json"), pets());
  const read = await readModel(app);
  assert.ok(read.ok && (await planMigration(app, read.value.model, read.value.packages)).ok);
  assert.ok((await finishMigration(app, { slug: "first" })).ok);
  const past = await readHistory(app);
  assert.ok(past.ok && (await expandDatabase({ database: { ...setup, name }, history: past.history })).ok);
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  const add = (
    workspace: string,
    records: readonly { readonly id: number; readonly name: string; readonly last: string | null }[],
  ) =>
    database.transaction(workspace, async ({ build, run }) => {
      const at = stored("datetime", "2026-12-01T00:00:00Z");
      const rows = records.map((one) => ({
        ...{ workspace_id: workspace, version: 1, edit_version: 1, created_at: at, updated_at: at },
        ...{ ...one, id: id(one.id) },
      }));
      for (let from = 0; from < rows.length; from += 1000) {
        await run(build.insertInto("customer").values(rows.slice(from, from + 1000)));
      }
    });
  withFields(surname, fullName());
  writeFileSync(join(app, "schema/pet.json"), pets(tag, letters));
  writeFileSync(join(app, "migrations/next.ts"), codeWith(change));
  await works("plan");
  await works("finish", "--name=names");
  /** The code of the finished migration, corrected. */
  const correct = async (changed: string) => {
    const file =
      readdirSync(join(app, "migrations")).find((one) => one.endsWith("-names.ts")) ?? assert.fail("no code");
    const types = `./${file.replace(/ts$/, "types.ts")}`;
    writeFileSync(join(app, "migrations", file), codeWith(changed).replace("./next.types.ts", types));
    assert.ok((await finishMigration(app, {}, describeCode)).ok);
  };
  const names = async (workspace: string) => {
    const shape = { id: "id", full_name: "text", version: "integer", edit_version: "integer" } as const;
    return database.read(workspace, ({ build, rows }) =>
      rows(
        build.selectFrom("customer").select(Object.keys(shape)).where("workspace_id", "=", workspace).orderBy("id"),
        shape,
      ),
    );
  };
  return { app, name, expand, correct, database, add, names, send };
}
const joined = 'return { fullName: last === null ? name : name + " " + last };';

test(`S-088.1 ${engine}: code that is stopped among 2,000 records goes on, changes none twice, and leaves what somebody entered`, async (t) => {
  const { name, expand, database, add, names, send } = await customersWithCode(t, joined);
  const kims = Array.from({ length: 1999 }, (_, at) => ({ id: 1000 + at, name: "Kim", last: `Berg ${at}` }));
  await add(acme, kims);
  await add(birch, [{ id: 4000, name: "Tom", last: null }]);
  const [at, form] = [stored("datetime", new Date().toISOString()), 1];
  await database.transaction(birch, ({ build, run }) =>
    run(
      build.insertInto("sys_trash").values({
        ...{
          workspace_id: birch,
          record: id(4001),
          collection: "app.col_customer",
          deletion: id(9),
          at,
          form,
          version: 2,
        },
        values: stored("json", {
          "app.fld_name": "Ana",
          "app.fld_last": "Lind",
          createdAt: "2026-12-01T00:00:00.000Z",
        }),
      }),
    ),
  );
  // For good, once the first 1,000 are saved: a run that loses one connection alone opens another one.
  let isLost = false;
  let hasCommitted = false;
  const { port } = await line(t, async (sent, cut) => {
    const isHalf = async () => {
      const [row] = await send("SELECT count(*) AS number FROM customer WHERE full_name IS NOT NULL").catch(() => []);
      return Number(row?.["number"] ?? 0) > 0;
    };
    isLost ||= hasCommitted && (await isHalf());
    hasCommitted = /COMMIT/iu.test(sent);
    if (isLost) {
      cut();
    }
  });
  const stopped = await expand(addressOf(name, port));
  assert.deepEqual([stopped.status, isLost], [1, true], stopped.stdout);
  assert.equal((await names(acme)).filter((one) => one.full_name !== null).length, 1000);
  // As if the minute was over for which the lost run keeps others out. Somebody has entered another name meanwhile.
  await send("UPDATE sys_migration_lease SET expires_at = '2020-01-01'");
  await send(`UPDATE customer SET full_name = 'Entered', version = 3, edit_version = 3 WHERE id = '${id(1000)}'`);

  const { status, stdout } = await expand();
  assert.equal(status, 0, stdout);
  const [entered, ...others] = await names(acme);
  assert.deepEqual({ ...entered }, { id: id(1000), full_name: "Entered", version: 3, edit_version: 3 });
  const isWrong = (one: (typeof others)[number], index: number) =>
    one.full_name !== `Kim Berg ${index + 1}` || one.version !== 2 || one.edit_version !== 1;
  assert.deepEqual(others.filter(isWrong), []);
  const [entries] = await send("SELECT count(*) AS number FROM sys_change");
  assert.equal(Number(entries?.["number"]), 2000, "one for each customer that is not in the trash");
  const [trashed] = await database.read(birch, ({ build, rows }) =>
    rows(build.selectFrom("sys_trash").select(["values", "version"]).where("workspace_id", "=", birch), {
      ...{ values: "json", version: "integer" },
    }),
  );
  assert.deepEqual([Object(trashed?.values)["app.fld_full"], trashed?.version], ["Ana Lind", 2]);
});

test(`S-088.1 ${engine}: records that do not fit are named without a value, and each correction of the code goes over all of them again`, async (t) => {
  const { app, name, correct, database, add, names, send } = await customersWithCode(t, joined);
  await add(acme, [
    { id: 1000, name: "Kim", last: "Berg" },
    { id: 1001, name: "Ana", last: "Lind" },
    // Together they are more than the code gets at once.
    ...Array.from({ length: 12 }, (_, at) => ({ id: 1002 + at, name: `Tom ${at}`, last: "x".repeat(1_000_000) })),
  ]);
  await send(
    `INSERT INTO pet (workspace_id, id, version, edit_version, created_at, updated_at, name)
      VALUES ('${acme}', '${id(2000)}', 1, 1, '2027-01-01', '2027-01-01', 'Rexington')`,
  );
  const outcome = async () => {
    const past = await readHistory(app);
    assert.ok(past.ok);
    const done = await expandApp({ database: { ...setup, name }, history: past.history });
    const left = done.ok ? [] : done.problems.map(({ message }) => message.replace(/^.*? not work out /u, ""));
    return { left, workedOut: done.ok ? done.workedOut : [], all: JSON.stringify(done) };
  };
  const first = await outcome();
  assert.deepEqual(first.left, [
    "12 records of customer: a value that fullName does not take (12). 1 records of pet: a value that tag does not take (1). The others are done.",
  ]);
  assert.doesNotMatch(first.all, /xxx|Rexington/u);
  await send(`UPDATE customer SET full_name = 'Entered', version = 3 WHERE id = '${id(1001)}'`);

  const toms = (text: (at: number) => string) => Array.from({ length: 12 }, (_, at) => text(at));
  const all = async () => (await names(acme)).map((one) => one.full_name);
  const onlyPet = ["1 records of pet: a value that tag does not take (1). The others are done."];
  const lastFirst = 'return { fullName: (last ?? "").slice(0, 5) + ", " + name };';
  await correct(lastFirst);
  assert.deepEqual((await outcome()).left, onlyPet);
  assert.deepEqual(await all(), ["Berg, Kim", "Entered", ...toms((at) => `xxxxx, Tom ${at}`)]);
  // The release that runs deletes the last one. It does not know the new field, so that goes along by the name of its column.
  const gone = id(1013);
  const [row] = await send(`SELECT sys_by_code_ AS noted FROM customer WHERE id = '${gone}'`);
  const noted = typeof row?.["noted"] === "string" ? JSON.parse(row["noted"]) : row?.["noted"];
  const deletedAt = stored("datetime", new Date().toISOString());
  await database.transaction(acme, ({ build, run }) =>
    run(
      build.insertInto("sys_trash").values({
        ...{ workspace_id: acme, record: gone, collection: "app.col_customer", deletion: id(9) },
        ...{ at: deletedAt, form: 1, version: 3 },
        values: stored("json", { "app.fld_name": "Tom 11", "app.fld_last": "xxxxxx" }),
        columns: stored("json", { full_name: "xxxxx, Tom 11", sys_by_code_: noted }),
      }),
    ),
  );
  await send(`DELETE FROM customer WHERE id = '${gone}'`);
  await correct("return { fullName: name };");
  assert.deepEqual((await outcome()).left, onlyPet);
  assert.deepEqual(await all(), ["Kim", "Entered", ...toms((at) => `Tom ${at}`).slice(0, 11)]);
  const [trashed] = await database.read(acme, ({ build, rows }) =>
    rows(build.selectFrom("sys_trash").select(["values", "columns"]).where("workspace_id", "=", acme), {
      ...{ values: "json", columns: "json" },
    }),
  );
  const [inValues, inColumns] = [Object(trashed?.values), Object(trashed?.columns)];
  assert.deepEqual([inValues["app.fld_full"], Object.keys(inColumns)], ["Tom 11", ["sys_by_code_"]]);
  // The code from before comes back. It had done all customers once, and has to do them again.
  await correct(lastFirst);
  await send("UPDATE pet SET name = 'Rex'");
  assert.deepEqual((await outcome()).workedOut, [
    { collection: "customer", value: 13, empty: 0, nothing: 0, kept: 1 },
    { collection: "pet", value: 1, empty: 0, nothing: 0, kept: 0 },
  ]);
  assert.deepEqual(await all(), ["Berg, Kim", "Entered", ...toms((at) => `xxxxx, Tom ${at}`).slice(0, 11)]);
});
