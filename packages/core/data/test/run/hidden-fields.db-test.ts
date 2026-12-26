// RFC 49 rule 31: while a plugin is disabled, nobody hears of the fields that it left in a table.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Json } from "@unpublished/contracts";
import {
  expand,
  finishMigration,
  makeTestDatabase,
  openDatabase,
  planMigration,
  readHistory,
  stored,
  tablesOf,
} from "@unpublished/database";
import { type Field, hashOf, type Model, plainForm, type Ref } from "@unpublished/schema";
import { makeFinder } from "../../src/find/find.ts";
import { asked } from "../save/support/changing.ts";
import { type Acting, access, acme, ana, begun, model as given, idOf, member } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const csat = (id: string) => ({ owner: "csat", id });
const loose = { required: false, unique: false } as const;
const added: readonly Field[] = [
  {
    ...{ ...csat("fld_cs_agt"), name: "csat_agent", type: "relation", target: { owner: "core", id: "col_member" } },
    ...{ global: false, onDelete: "unlink", ...loose },
  },
  { ...csat("fld_cs_cod"), name: "csat_code", type: "string", max: 20, required: false, unique: false },
  { ...csat("fld_cs_skp"), name: "csat_skip", type: "boolean", default: false, required: false },
];

/** Tickets and customers, as merging gives them, so that a migration with them can be read again. */
function merged(more: readonly Field[]): Model {
  const collections = given.collections
    .filter(({ name }) => ["customer", "ticket"].includes(name))
    .map((one) => (one.name === "ticket" ? { ...one, fields: [...one.fields, ...more] } : one))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1));
  const pointersTo = ({ owner, id }: Ref) =>
    collections.flatMap(({ owner: from, id: collection, fields }) =>
      fields
        .filter((field) => field.type === "relation" && field.target.owner === owner && field.target.id === id)
        .map((field) => ({
          collection: { owner: from, id: collection },
          field: { owner: field.owner, id: field.id },
        })),
    );
  const content = {
    format: 1,
    collections: collections.map((one) => ({ ...one, pointedAtBy: pointersTo(one) })),
    core: given.core.map((one) => ({ ...one, pointedAtBy: pointersTo(one) })),
  } as const;
  return { ...content, hash: hashOf(plainForm(content as unknown as Json)) };
}

const enabled = [merged(added), { csat: "@example/csat" }] as const;
const disabled = [merged([]), {}] as const;
const [model] = disabled;

/** A database after these migrations, as the app without the plugin uses it. */
async function after(t: TestContext, ...plans: readonly (typeof enabled | typeof disabled)[]) {
  const folder = await mkdtemp(join(tmpdir(), "hidden-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [next, packages] of plans) {
    const planned = await planMigration(folder, next, packages);
    assert.ok(planned.ok, JSON.stringify(planned));
    const done = await finishMigration(folder, { slug: "step" });
    assert.ok(done.ok, JSON.stringify(done));
  }
  const read = await readHistory(folder);
  assert.ok(read.ok, JSON.stringify(read));
  const { finished } = read.history;
  const { options } = await databaseFor(t, given);
  const { name, remove } = await makeTestDatabase({ ...options, name: engine === "postgres" ? "postgres" : "mysql" });
  t.after(remove);
  const built = tablesOf(engine, model);
  assert.ok(built.ok);
  const own = { ...options, name };
  const database = await openDatabase(own);
  t.after(() => database.close(AbortSignal.timeout(2000)));
  const run = async (count: number) => {
    const outcome = await expand({ database: own, history: { finished: finished.slice(0, count) } });
    assert.ok(outcome.ok, JSON.stringify(outcome));
  };
  const folds = built.tables.find((one) => one.folds !== undefined && one.collection.id === "col_ticket")?.name;
  assert.ok(folds);
  return { database, tables: built.tables, folds, run };
}
type Desk = Awaited<ReturnType<typeof after>>;

type Begun = ReturnType<typeof begun>;
/** One action, with its history. New IDs begin behind `number`. */
const acting = <T>({ database, tables }: Desk, number: number, work: (at: Begun) => Promise<T>, as: Acting = {}) =>
  database.transaction(acme, async (session) => {
    const at = begun(session, tables, { ...as, from: number + 1, head: { ...as.head, id: idOf(number) } });
    const answer = await work(at);
    await at.save.end([]);
    return answer;
  });
const first = idOf(1);
const makeFirst = (desk: Desk) =>
  acting(desk, 100, ({ create }) => create({ id: first, title: "first", reference: "first" }));

const ofPlugin = { csat_code: "C1", csat_skip: true, csat_agent_id: idOf(50) };
/** As the release with the plugin saves it: the member, and the fields of the first ticket with their folded form. */
async function saveOfPlugin({ database, folds }: Desk) {
  const moment = stored("datetime", "2026-12-23T10:00:00Z");
  const always = { version: 1, edit_version: 1, created_at: moment, updated_at: moment };
  await database.transaction(acme, async ({ build, run }) => {
    const person = { workspace_id: acme, id: idOf(50), ...always, kind: "person", state: "active" };
    await run(build.insertInto("sys_member").values(person));
    for (const [table, values] of [
      ["ticket", ofPlugin],
      [folds, { csat_code: "c1" }],
    ] as const) {
      const changed = run(
        build.updateTable(table).set(values).where("workspace_id", "=", acme).where("id", "=", first),
      );
      assert.equal(await changed, 1);
    }
  });
}
/** What stands in the columns of the plugin, by the ID of the ticket. */
async function leftIn({ database, folds }: Desk) {
  const rows = await database.read(acme, ({ build, rows: ask }) =>
    ask(
      build
        .selectFrom("ticket")
        .innerJoin(`${folds} as f`, (join) =>
          join.onRef("f.id", "=", "ticket.id").onRef("f.workspace_id", "=", "ticket.workspace_id"),
        )
        .select(["ticket.id", "ticket.csat_code", "ticket.csat_skip", "ticket.csat_agent_id", "f.csat_code as fold"])
        .where("ticket.workspace_id", "=", acme)
        .orderBy("ticket.id"),
      { id: "id", csat_code: "text", csat_skip: "boolean", csat_agent_id: "id", fold: "text" },
    ),
  );
  return rows.map((row) => ({ ...row }));
}
const kept = { id: first, ...ofPlugin, fold: "c1" };

/** What somebody hears: the answer, or all of the error. */
const heard = async (work: Promise<unknown>) => {
  try {
    return { answer: await work };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { ...error, name: error.name, message: error.message, cause: error.cause };
  }
};

/** Everything that an app can ask of `data` so far. `name` is the field that it asks for, and new IDs begin at `from`. */
async function answersOf(desk: Desk, name: string, from: number) {
  const { database, tables } = desk;
  const finder = makeFinder({ model, tables, access });
  const find = (question: object) =>
    finder.find(
      database,
      acme,
      { from: "ticket", ...question },
      { ...{ asker: ana, bearers: [member("writer")], now: "2026-12-23T10:00:00.000Z", zone: "UTC" } },
    );
  let next = from;
  const act = (work: (at: Begun) => Promise<unknown>, as?: Acting) => {
    next += 10;
    return heard(acting(desk, next, work, as));
  };
  const change = (values: object, seen?: object) =>
    act(async ({ data }) => {
      const { version } = await data("ticket").get(first);
      return data("ticket").update(first, { ...values }, seen ?? { version });
    }, asked());
  const get = (options: object = {}) => act(({ data }) => data("ticket").get(first, options));
  return {
    list: await heard(find({})),
    selected: await heard(find({ select: ["title", name] })),
    filtered: await heard(find({ where: { field: name, op: "eq", value: "C1" } })),
    sorted: await heard(find({ sort: [name] })),
    included: await heard(find({ include: { [name]: true } })),
    one: await get(),
    "one with the field": await get({ select: [name] }),
    created: await act(({ create }) => create({ title: "new" })),
    "created with the field": await act(({ create }) => create({ title: "new", [name]: "C1" })),
    "a value that another one has": await act(({ create }) => create({ title: "new", reference: "first" })),
    changed: await change({ title: `changed ${from}` }),
    "changed with the field": await change({ title: "b", [name]: "C2" }),
    "changed by somebody who saw an old version": await change({ title: "b" }, { version: 1 }),
    "a link to nothing": await act(({ create }) => create({ title: "new", customer: idOf(999) })),
  };
}

/** Two databases with one ticket: the plugin of one is disabled now, and the other never had it. */
async function both(t: TestContext) {
  const [with_, never] = [await after(t, enabled, disabled, enabled), await after(t, disabled)];
  await with_.run(1);
  await never.run(1);
  await makeFirst(with_);
  await makeFirst(never);
  await saveOfPlugin(with_);
  await with_.run(2);
  return { with_, never };
}

test(`${engine}: RFC 49 rule 31: no answer and no error says that a disabled plugin left fields`, async (t) => {
  const { with_, never } = await both(t);
  const names = ["csat_code", "csat_skip", "csat_agent", "csat_agent_id"];
  for (const [index, name] of names.entries()) {
    const from = 1000 * (index + 1);
    assert.deepEqual(await answersOf(with_, name, from), await answersOf(never, name, from), name);
  }
  // Here no question names one. So whatever names it did not get it from there.
  const answers = await answersOf(with_, "unknown", 9000);
  assert.doesNotMatch(JSON.stringify(answers), /csat|fld_cs|C1/);
  const { list, one, created, changed } = answers;
  assert.ok([list, one, created, changed].every((heardOf) => "answer" in heardOf));
});

test(`${engine}: RFC 49 rule 31: a record that changes while a field is hidden keeps its value until the plugin is back`, async (t) => {
  const { with_ } = await both(t);
  const change = (number: number, version: number, values: object) =>
    acting(with_, number, ({ data }) => data("ticket").update(first, { ...values }, { version }), asked());
  // Each of these texts has its folded form in the same row as that of the hidden one.
  assert.deepEqual(await change(200, 1, { title: "Changed", team: "Sales", priority: "low" }), { version: 2 });
  assert.deepEqual(await change(300, 2, { title: "Again", reference: null, team: null }), { version: 3 });
  const { id } = await acting(with_, 400, ({ create }) => create({ title: "new" }));
  const nothing = { id, csat_code: null, csat_skip: null, csat_agent_id: null, fold: null };
  assert.deepEqual(await leftIn(with_), [kept, nothing]);
  await with_.run(3);
  assert.deepEqual(await leftIn(with_), [kept, nothing]);
});
