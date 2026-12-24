// RFC 24 rule 30 on a server: a new record gets the next number of its workspace, and each number is there once.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { openDatabase } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import type { Attempt } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import { access, acme, ana, anaId, birch, catalog, idOf, member, model, now } from "./support/desk.ts";

const never = new AbortController().signal;

async function desk(t: TestContext, max = 2) {
  const { tables, options } = await databaseFor(t, model);
  const database = await openDatabase({ ...options, max });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  const store = makeRecordStore(database, { model, tables, access, catalog });
  let last = 0;
  const newId = () => {
    last += 1;
    return idOf(last);
  };
  /** One action that makes a record in each of these collections, and then does the rest. */
  const make = (names: readonly string[], workspace = acme, rest: () => unknown = () => {}) => {
    const id = newId();
    const work = async ({ begin }: Attempt) => {
      const head = { id, now, newId, action: "invoice.make", cause: "request", caller: "member:1" } as const;
      const save = begin({ ...head, member: anaId });
      const { data } = save.part({ name: "invoice.make", by: ana }, [member("writer")]);
      const made: string[] = [];
      for (const name of names) {
        made.push((await data(name).create({})).id);
      }
      await rest();
      await save.end([]);
      return made;
    };
    return store.attempt(workspace, work, never);
  };
  /** The number of each record of the collection, by its ID. */
  const numbers = (name = "invoice", workspace = acme) =>
    database.read(workspace, async ({ build, rows }) => {
      const query = build.selectFrom(name).select(["id", "number"]).where("workspace_id", "=", workspace);
      const found = await rows(query.orderBy("number"), { id: "id", number: "integer" });
      return new Map(found.map(({ id, number }) => [String(id), number]));
    });
  return { store, database, make, numbers };
}
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

test(`${engine}: 50 at once have each number once`, async (t) => {
  const { make, numbers } = await desk(t, 10);
  const saved: string[] = [];
  const all = upTo(50).map(async () => saved.push(...(await make(["invoice"]))));
  await Promise.all(all);
  const made = await numbers();
  assert.deepEqual([...made.values()], upTo(50));
  assert.deepEqual(new Set(saved), new Set(made.keys()));
});

test(`${engine}: a later number belongs to a record that was saved later: the second one waits until the first is saved`, async (t) => {
  const { make, numbers } = await desk(t);
  await make(["invoice"]);
  const [isMade, isOver] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const ended: string[] = [];
  const first = make(["invoice"], acme, () => {
    isMade.resolve();
    return isOver.promise;
  }).finally(() => ended.push("first"));
  await Promise.race([isMade.promise, first]);
  const second = make(["invoice"]).finally(() => ended.push("second"));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(ended, []);
  isOver.resolve();
  const [[one = ""], [two = ""]] = await Promise.all([first, second]);
  const made = await numbers();
  assert.deepEqual([made.get(one), made.get(two)], [2, 3]);
});

test(`${engine}: the first two of a workspace at once get 1 and 2`, async (t) => {
  const { make, numbers } = await desk(t);
  await Promise.all([make(["invoice"]), make(["invoice"])]);
  assert.deepEqual([...(await numbers()).values()], [1, 2]);
});

test(`${engine}: an action that fails leaves no gap, and two in one action follow each other`, async (t) => {
  const { make, numbers } = await desk(t);
  const failed = new Error("it failed");
  const fail = () => {
    throw failed;
  };
  await assert.rejects(make(["invoice"], acme, fail), failed);
  const [one = "", two = ""] = await make(["invoice", "invoice"]);
  await assert.rejects(make(["invoice"], acme, fail), failed);
  const [three = ""] = await make(["invoice"]);
  const made = await numbers();
  assert.deepEqual([made.get(one), made.get(two), made.get(three)], [1, 2, 3]);
});

test(`${engine}: (S) each workspace and each collection counts for itself`, async (t) => {
  const { make, numbers } = await desk(t);
  await make(["invoice", "invoice", "receipt"]);
  await make(["invoice"], birch);
  const all = [numbers(), numbers("receipt"), numbers("invoice", birch)];
  assert.deepEqual(
    (await Promise.all(all)).map((made) => [...made.values()]),
    [[1, 2], [1], [1]],
  );
});

test(`${engine}: the number stands in the history, and a new record that is sent twice takes no second one`, async (t) => {
  const { store, database, make, numbers } = await desk(t);
  const id = idOf(900);
  const send = () =>
    store.attempt(
      acme,
      async ({ begin }) => {
        const head = {
          id: idOf(901),
          now,
          newId: () => assert.fail(),
          action: "invoice.create",
          cause: "request",
        } as const;
        const save = begin({ ...head, caller: "member:1", member: anaId });
        const part = save.part({ name: "invoice.create", by: ana, asked: true }, [member("writer")]);
        await part.data("invoice").create({ id });
        if (!part.repeated) {
          await save.end([]);
        }
        return part.repeated;
      },
      never,
    );
  assert.deepEqual((await Promise.all([send(), send()])).toSorted(), [false, true]);
  assert.equal(await send(), true);
  await make(["invoice"]);
  assert.deepEqual([...(await numbers()).values()], [1, 2]);
  const history = await database.read(acme, ({ build, rows }) =>
    rows(
      build.selectFrom("sys_change_values").select("values").where("workspace_id", "=", acme).where("record", "=", id),
      { values: "json" },
    ),
  );
  assert.deepEqual(
    history.map(({ values }) => Object.values(Object(values)).map((change) => (change as unknown[]).slice(0, 2))),
    [[[{ value: null }, { value: 1 }]]],
  );
});
