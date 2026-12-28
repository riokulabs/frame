// `migrate expand` on records that are there: the real program gives them the fill values (RFC 19 rules 31 to 35).
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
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

const fullName = (required = false) => ({ id: "fld_full", name: "fullName", type: "string", max: 60, required, personal: true });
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
const pets = changeRecords<Before, After>()("pet", { from: ["name"], to: ["tag"], change: ({ name }) => ({ tag: name }) });
export default [customers, pets];
`;
const pets = (...fields: readonly object[]) =>
  JSON.stringify({
    ...{ format: 1, id: "col_pet", name: "pet", plural: "pets", scope: "workspace" },
    fields: [{ id: "fld_call", name: "name", type: "text", required: false, personal: false }, ...fields],
  });
const tag = { id: "fld_tag", name: "tag", type: "string", max: 5, required: false, personal: false };

/** Customers with a first and a last name, and a migration whose code makes one name of both. Pets get a short tag. */
async function customersWithCode(t: TestContext, change: string) {
  const { app, name, send } = await appAfter(t, "resolve");
  const works = async (...args: string[]) => {
    const { status, stdout } = await runBeside(app, ["migrate", ...args]);
    assert.equal(status, 0, stdout);
  };
  const withFields = (...fields: readonly object[]) =>
    writeFileSync(join(app, "schema/customer.json"), JSON.stringify({ ...customer, fields: [...customer.fields, ...fields] }));
  const expand = (variables = addressOf(name)) => runBeside(app, ["migrate", "expand", "--json"], variables);
  withFields(surname);
  writeFileSync(join(app, "schema/pet.json"), pets());
  await works("plan");
  await works("finish", "--name=first");
  assert.equal((await expand()).status, 0);
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  const add = (workspace: string, records: readonly { readonly id: number; readonly name: string; readonly last: string | null }[]) =>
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
  writeFileSync(join(app, "schema/pet.json"), pets(tag));
  await works("plan", "--code=customer");
  writeFileSync(join(app, "migrations/next.ts"), codeWith(change));
  await works("plan");
  await works("finish", "--name=names");
  /** The code of the finished migration, corrected. */
  const correct = async (changed: string) => {
    const file = readdirSync(join(app, "migrations")).find((one) => one.endsWith("-names.ts")) ?? assert.fail("no code");
    const types = `./${file.replace(/ts$/, "types.ts")}`;
    writeFileSync(join(app, "migrations", file), codeWith(changed).replace("./next.types.ts", types));
    await works("finish");
  };
  const names = async (workspace: string) => {
    const shape = { id: "id", full_name: "text", version: "integer", edit_version: "integer" } as const;
    return database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom("customer").select(Object.keys(shape)).where("workspace_id", "=", workspace).orderBy("id"), shape),
    );
  };
  return { name, expand, correct, database, add, names, send };
}
const joined = 'return { fullName: last === null ? name : name + " " + last };';

test(`S-088.1 ${engine}: code that is stopped among 3,000 records goes on, changes none twice, and leaves what somebody entered`, async (t) => {
  const { name, expand, database, add, names, send } = await customersWithCode(t, joined);
  await add(acme, Array.from({ length: 2999 }, (_, at) => ({ id: 1000 + at, name: "Kim", last: `Berg ${at}` })));
  await add(birch, [{ id: 1000, name: "Tom", last: null }]);
  const [at, form] = [stored("datetime", new Date().toISOString()), 1];
  await database.transaction(birch, ({ build, run }) =>
    run(
      build.insertInto("sys_trash").values({
        ...{ workspace_id: birch, record: id(1001), collection: "app.col_customer", deletion: id(9), at, form, version: 2 },
        values: stored("json", { "app.fld_name": "Ana", "app.fld_last": "Lind", createdAt: "2026-12-01T00:00:00.000Z" }),
      }),
    ),
  );
  let saved = 0;
  const { port } = await line(t, (sent, _, cutThis) => {
    if (/INSERT INTO .sys_change.? /iu.test(sent)) {
      saved += 1;
      if (saved === 2) {
        cutThis();
      }
    }
  });
  const stoppedRun = await expand(addressOf(name, port));
  assert.equal(stoppedRun.status, 1, stoppedRun.stdout);
  assert.equal((await names(acme)).filter((one) => one.full_name !== null).length, 1000);
  // Somebody enters another name, and the history of that is gone by now.
  await send(`UPDATE customer SET full_name = 'Entered', version = 3, edit_version = 3 WHERE id = '${id(1000)}'`);

  const { status, stdout } = await expand();
  assert.equal(status, 0, stdout);
  const seen = await names(acme);
  assert.deepEqual({ ...seen[0] }, { id: id(1000), full_name: "Entered", version: 3, edit_version: 3 });
  assert.deepEqual(
    seen.slice(1).filter((one, index) => one.full_name !== `Kim Berg ${index + 1}` || one.version !== 2 || one.edit_version !== 1),
    [],
  );
  const entries = await send("SELECT id FROM sys_change");
  assert.deepEqual([entries.length, new Set(entries.map((row) => String(row["id"]))).size], [3000, 3000]);
  const [trashed] = await database.read(birch, ({ build, rows }) =>
    rows(build.selectFrom("sys_trash").select(["values", "version"]).where("workspace_id", "=", birch), {
      ...{ values: "json", version: "integer" },
    }),
  );
  assert.deepEqual([Object(trashed?.values)["app.fld_full"], trashed?.version], ["Ana Lind", 2]);
});

test(`S-088.1 ${engine}: a record that does not fit is named without its value, and corrected code goes over all others again`, async (t) => {
  const { expand, correct, add, names, send } = await customersWithCode(t, joined);
  const large = "x".repeat(1_000_000);
  await add(acme, [
    { id: 1000, name: "Kim", last: "Berg" },
    { id: 1001, name: "Ana", last: "Lind" },
    // Together they are more than the code gets at once.
    ...Array.from({ length: 12 }, (_, at) => ({ id: 1002 + at, name: `Tom ${at}`, last: large })),
  ]);
  const first = await expand();
  const [problem] = JSON.parse(first.stdout).problems;
  assert.deepEqual([first.status, problem.code, first.stdout.includes("xxx")], [1, "migration.records_left", false]);
  assert.match(problem.message, /could not work out 12 records of customer: a value that fullName does not take \(12\)/u);
  await send(`UPDATE customer SET full_name = 'Entered', version = 3 WHERE id = '${id(1001)}'`);

  await correct('return { fullName: (last ?? "").slice(0, 5) + ", " + name };');
  const second = await expand();
  assert.equal(second.status, 0, second.stdout);
  assert.deepEqual(JSON.parse(second.stdout).result.workedOut, [
    { collection: "customer", value: 13, empty: 0, nothing: 0, kept: 1 },
    { collection: "pet", value: 0, empty: 0, nothing: 0, kept: 0 },
  ]);
  assert.deepEqual(
    (await names(acme)).map((one) => one.full_name),
    ["Berg, Kim", "Entered", ...Array.from({ length: 12 }, (_, at) => `xxxxx, Tom ${at}`)],
  );
});

test(`S-088.1 ${engine}: code that is corrected and then put back works out the records again that the other one had changed`, async (t) => {
  const { expand, correct, add, names, send } = await customersWithCode(t, joined);
  await add(acme, [{ id: 1000, name: "Kim", last: "Berg" }]);
  await send(
    `INSERT INTO pet (workspace_id, id, version, edit_version, created_at, updated_at, name)
      VALUES ('${acme}', '${id(2000)}', 1, 1, '2027-01-01', '2027-01-01', 'Rexington')`,
  );
  const outcome = async () => {
    const { stdout } = await expand();
    const { problems } = JSON.parse(stdout);
    return [problems.map(({ code }: { code: string }) => code), (await names(acme))[0]?.full_name];
  };
  // The customers are done each time, and the pet is left.
  assert.deepEqual(await outcome(), [["migration.records_left"], "Kim Berg"]);
  await correct('return { fullName: last + ", " + name };');
  assert.deepEqual(await outcome(), [["migration.records_left"], "Berg, Kim"]);
  await correct(joined);
  await send("UPDATE pet SET name = 'Rex'");
  assert.deepEqual(await outcome(), [[], "Kim Berg"]);
  assert.equal((await send("SELECT tag FROM pet"))[0]?.["tag"], "Rex");
});
