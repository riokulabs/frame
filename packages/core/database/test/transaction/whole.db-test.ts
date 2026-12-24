import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Field } from "@unpublished/schema";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import type { Shape } from "../../src/transaction/rows.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { fromOther } from "../../src/transaction/values.ts";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { type Form, forms, same, storedAs, types } from "../support/edges.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const idOf = (n: number) => `019b0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];
const columnOf = (form: Form) => `v_${form.toLowerCase()}`;
const all: Shape = Object.fromEntries(forms.map((form) => [columnOf(form), form]));
const free = { required: false, unique: false } as const;
/** Each type that has a column, for a field of the name `f`. */
const fields: Readonly<Record<Exclude<Field["type"], "file" | "number">, object>> = {
  string: { max: 512, ...free },
  text: { required: false },
  enum: { options: ["a"], ...free },
  state: {
    ...{ initial: app("st_a"), transitions: [] },
    states: [{ id: "st_a", name: "a", category: "active", effects: [] }],
  },
  ...{ integer: free, bigint: free, decimal: { precision: 12, scale: 2, ...free }, float: free, boolean: free },
  ...{ date: free, time: free, datetime: free, money: free, period: free, zonedDatetime: free },
  relation: { target: { owner: "core", id: "col_member" }, global: false, onDelete: "restrict", ...free },
};
/** What is in each of their columns that holds a text. */
const texts: Readonly<Partial<Record<Field["type"], Readonly<Record<string, string>>>>> = {
  ...{ string: { f: "Printer" }, text: { f: "It burns." }, enum: { f: "a" }, state: { f: "st_a" } },
  ...{ money: { f_currency: "EUR" }, zonedDatetime: { f_zone: "Europe/Berlin" } },
};
const failed = { name: "DatabaseError", code: "database.failed" };

/** A table with a column of each form, as a newer release could have made it. `ask` is somebody beside the framework. */
async function desk(t: TestContext, engine: Engine) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 2 });
  const ask = (text: string) => pool.use(({ query }) => query(text, []));
  const columns = forms.map((form) => `${columnOf(form)} ${types[form][engine]}`);
  await ask(
    `CREATE TABLE edge (workspace_id uuid, id uuid, ${columns.join(", ")}, constructor bigint, PRIMARY KEY (workspace_id, id))`,
  );
  // Also when the test fails. Otherwise its connection would keep the process alive.
  return { ask, ...callsOf(engine, pool), [Symbol.asyncDispose]: () => pool.close(AbortSignal.timeout(2000)) };
}
const add = (session: Session, id: string, values: Readonly<Record<string, unknown>> = {}) =>
  session.run(session.build.insertInto("edge").values({ workspace_id: session.workspaceId, id, ...values }));

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 71 and 72: a value that no form names is kept, also at the edges`, async (t) => {
    await using db = await desk(t, engine);
    for (const form of forms) {
      const column = columnOf(form);
      const values: readonly unknown[] = same[form];
      const ids = values.map((_, index) => idOf(index));
      const { known, unknown } = await db.transaction(acme, async (session) => {
        await session.run(session.build.deleteFrom("edge").where("workspace_id", "=", acme));
        for (const [index, value] of values.entries()) {
          await add(session, idOf(index), { [column]: storedAs(form, value) });
        }
        return {
          known: await session.whole("edge", ids, all),
          unknown: await session.whole("edge", ids, { id: "id" }),
        };
      });
      assert.deepEqual(
        known.map(({ row }) => row[column]),
        values,
        form,
      );
      assert.deepEqual(
        unknown.map(({ row }) => row),
        ids.map((id) => ({ id })),
      );
      assert.deepEqual(
        unknown.map(({ others }) => fromOther(form, others[column] ?? null)),
        values,
        form,
      );
      // Those without a value are not there.
      assert.deepEqual(
        new Set(unknown.flatMap(({ others }) => Object.keys(others))),
        new Set(["workspace_id", column]),
      );
    }
  });

  test(`${engine}: RFC 16 rule 71: each type has its own form in "others", and an empty column is not there`, async (t) => {
    await using db = await desk(t, engine);
    const others = {
      v_id: two,
      v_text: "null",
      v_integer: "-9007199254740991",
      v_bigint: "9007199254740993",
      v_decimal: "12.50",
      v_float: 0.1,
      v_boolean: false,
      v_date: "0001-01-01",
      v_time: "23:59:59",
      v_datetime: "2026-12-22T10:00:00.500",
      v_localdatetime: "2026-03-29T02:30:00.000",
      v_json: "12",
      constructor: "7",
    };
    const given: readonly [Form, unknown][] = [
      ["id", two],
      ["text", "null"],
      ["integer", -9007199254740991],
      ["bigint", "9007199254740993"],
      ["decimal", "12.50"],
      ["float", 0.1],
      ["boolean", false],
      ["date", "0001-01-01"],
      ["time", "23:59:59"],
      ["datetime", "2026-12-22T10:00:00.500Z"],
      ["localDatetime", "2026-03-29T02:30:00"],
      // A text in JSON, and not the number.
      ["json", "12"],
    ];
    await db.transaction(acme, async (session) => {
      const values = given.map(([form, value]) => [columnOf(form), storedAs(form, value)]);
      await add(session, one, { ...Object.fromEntries(values), constructor: 7 });
      await add(session, two);
      await add(session, three);
    });
    // `stored` makes an empty column of null, so only somebody else can write the JSON value.
    await db.ask(`UPDATE edge SET v_json = 'null' WHERE id = '${two}'`);
    const found = await db.read(acme, (session) =>
      session.whole("edge", [three, two, one], { workspace_id: "id", id: "id" }),
    );
    assert.deepEqual(found, [
      { row: { workspace_id: acme, id: one }, others },
      // The JSON value null is a value.
      { row: { workspace_id: acme, id: two }, others: { v_json: null } },
      { row: { workspace_id: acme, id: three }, others: {} },
    ]);
    assert.equal(Object.hasOwn(found[2]?.others ?? {}, "constructor"), false);
  });

  test(`${engine}: RFC 16 rule 71: the types of all fields are known, as the framework makes their tables`, async (t) => {
    await using db = await desk(t, engine);
    const kinds = Object.keys(fields) as (keyof typeof fields)[];
    const tableOf = (type: string) => `t_${type.toLowerCase()}`;
    const collections = kinds.map((type) =>
      collection(app(`col_${type.toLowerCase()}`), tableOf(type), [
        { ...app("fld_f"), name: "f", type, ...fields[type] } as Field,
      ]),
    );
    const built = tablesOf(engine, modelOf(...collections));
    assert.ok(built.ok);
    for (const statement of createStatements(engine, built.tables)) {
      await db.ask(statement);
    }
    const moment = "2026-12-23T10:00:00.000";
    const always = { workspace_id: acme, edit_version: "1", created_at: moment, updated_at: moment };
    for (const type of kinds) {
      const row = { ...always, id: one, version: "1", ...texts[type] };
      const values = Object.values(row).map((value) => `'${value}'`);
      await db.ask(`INSERT INTO ${tableOf(type)} (${Object.keys(row).join(", ")}) VALUES (${values.join(", ")})`);
      const found = await db.read(acme, (session) =>
        session.whole(tableOf(type), [one], { id: "id", version: "integer" }),
      );
      assert.deepEqual(found, [{ row: { id: one, version: 1 }, others: { ...always, ...texts[type] } }], type);
    }
  });

  test(`${engine}: (S) RFC 16 rules 68 and 71: the row of another workspace is not there`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, one, { v_text: "ours" }));
    await db.transaction(birch, async (session) => {
      await add(session, one, { v_text: "theirs" });
      await add(session, two, { v_text: "theirs" });
    });
    const found = await db.read(acme, (session) => session.whole("edge", [two, one, three, one], { id: "id" }));
    assert.deepEqual(found, [{ row: { id: one }, others: { workspace_id: acme, v_text: "ours" } }]);
  });

  test(`${engine}: (S) RFC 16 rule 68: a wrong table or ID does not reach the server`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, async (session) => {
      await add(session, one);
      const wrong: [string, unknown][] = [
        ["edge` where 1 = 1 #", one],
        ['edge" where 1 = 1 --', one],
        ["information_schema.tables", one],
        ...["one", "", `${one}' or 1 = 1`, 1, null, { id: one }, [one]].map((id): [string, unknown] => ["edge", id]),
      ];
      for (const [table, id] of wrong) {
        // At once, and not through a promise: one that nobody waits for undoes the transaction.
        assert.throws(() => session.whole(table, [one, id as string], { id: "id" }), TypeError, `${table} ${id}`);
      }
      assert.deepEqual(await session.whole("edge", [], { id: "id" }), []);
      // The transaction still works, so the server heard nothing.
      assert.equal((await session.whole("edge", [one], { id: "id" })).length, 1);
    });
  });

  test(`${engine}: RFC 16 rule 71: it locks nothing`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, one));
    await db.transaction(acme, async (session) => {
      await session.whole("edge", [one], { id: "id" });
      const { count } = await db.ask(`UPDATE edge SET v_text = 'new' WHERE id = '${one}'`);
      assert.equal(count, 1);
    });
  });

  test(`${engine}: RFC 16 rule 71: what the framework never makes is an error, and is not left out`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, one));
    const read = (shape: Shape) => db.read(acme, (session) => session.whole("edge", [one], shape));
    const strange = {
      postgres: ["integer", "real", "bytea", "inet", "interval", "text[]"],
      mariadb: [
        "int",
        "float",
        "tinyint",
        "varbinary(9)",
        "blob",
        "inet6",
        "binary(9)",
        "enum('a')",
        "set('a')",
        "timestamp NULL",
        "year",
      ],
    };
    for (const type of strange[engine]) {
      await db.ask(`ALTER TABLE edge ADD COLUMN strange ${type}`);
      await assert.rejects(read({ id: "id" }), failed, type);
      await db.ask("ALTER TABLE edge DROP COLUMN strange");
    }
    // As somebody else than the framework could write it.
    await db.ask("UPDATE edge SET v_json = '1e400'");
    await assert.rejects(read({ id: "id" }), failed);
    await db.ask("UPDATE edge SET v_json = NULL");
    // Here every column has a form, and one of them is no column.
    await assert.rejects(read({ id: "id", gone: "text" }), TypeError);
    const query = ({ build }: Session) => build.selectFrom("edge").selectAll().where("workspace_id", "=", acme);
    await assert.rejects(
      db.read(acme, (session) => session.rows(query(session), { id: "id" })),
      TypeError,
    );
  });
}
