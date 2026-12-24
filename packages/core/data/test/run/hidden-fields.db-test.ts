// RFC 49 rule 31: while a plugin is disabled, nobody hears of the fields that it left in a table.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Json } from "@unpublished/contracts";
import {
  type Database,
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
import { access, acme, ana, begun, model as given, idOf, member } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const csat = (id: string) => ({ owner: "csat", id });
const loose = { required: false, unique: false } as const;
const added: readonly Field[] = [
  {
    ...{ ...csat("fld_cs_agt"), name: "csat_agent", type: "relation", target: { owner: "core", id: "col_member" } },
    ...{ global: false, onDelete: "unlink", ...loose },
  },
  { ...csat("fld_cs_cod"), name: "csat_code", type: "string", max: 20, required: false, unique: true },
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
  return { database, tables: built.tables, run };
}
type Desk = Awaited<ReturnType<typeof after>>;

const moment = stored("datetime", "2026-12-23T10:00:00Z");
const always = { version: 1, edit_version: 1, created_at: moment, updated_at: moment };
const save = (database: Database, number: number, values: object, table = "ticket") =>
  database.transaction(acme, async ({ build, run }) => {
    await run(build.insertInto(table).values({ workspace_id: acme, id: idOf(number), ...always, ...values }));
  });
const own = (title: string) => ({ title, priority: "low", reference: title, status: "st_new" });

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
async function answersOf({ database, tables }: Desk, name: string, from: number) {
  const finder = makeFinder({ model, tables, access });
  const find = (question: object) =>
    finder.find(
      database,
      acme,
      { from: "ticket", ...question },
      {
        ...{ asker: ana, bearers: [member("writer")], now: "2026-12-23T10:00:00.000Z", zone: "UTC" },
      },
    );
  let next = from;
  const act = (work: (at: ReturnType<typeof begun>) => Promise<unknown>) => {
    next += 10;
    return heard(database.transaction(acme, (session) => work(begun(session, tables, { from: next }))));
  };
  const get = (options: object = {}) => act(({ data }) => data("ticket").get(idOf(1), options));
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
    "a link to nothing": await act(({ create }) => create({ title: "new", customer: idOf(999) })),
  };
}

test(`${engine}: RFC 49 rule 31: no answer and no error says that a disabled plugin left fields`, async (t) => {
  const [with_, never] = [await after(t, enabled, disabled), await after(t, disabled)];
  await with_.run(1);
  await never.run(1);
  await save(with_.database, 50, { kind: "person", state: "active" }, "sys_member");
  await save(with_.database, 1, { ...own("first"), csat_code: "C1", csat_skip: true, csat_agent_id: idOf(50) });
  await save(never.database, 1, own("first"));
  await with_.run(2);

  const names = ["csat_code", "csat_skip", "csat_agent", "csat_agent_id"];
  for (const [index, name] of names.entries()) {
    const from = 1000 * (index + 1);
    assert.deepEqual(await answersOf(with_, name, from), await answersOf(never, name, from), name);
  }
  // Here no question names one. So whatever names it did not get it from there.
  const answers = await answersOf(with_, "unknown", 9000);
  assert.doesNotMatch(JSON.stringify(answers), /csat|fld_cs|C1/);
  assert.equal("answer" in answers.list && "answer" in answers.one && "answer" in answers.created, true);

  // The one from before keeps its values, and the new ones have none.
  const rows = await with_.database.read(acme, ({ build, rows: ask }) =>
    ask(
      build
        .selectFrom("ticket")
        .select(["title", "csat_code", "csat_skip"])
        .where("workspace_id", "=", acme)
        .orderBy("id"),
      { title: "text", csat_code: "text", csat_skip: "boolean" },
    ),
  );
  assert.deepEqual(rows[0], { title: "first", csat_code: "C1", csat_skip: true });
  assert.ok(rows.length > 1);
  assert.ok(rows.slice(1).every((row) => row.csat_code === null && row.csat_skip === null));
});
