// RFC 24 rule 30 on a server: a new record gets the next number of its workspace, and each number is there once.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { openDatabase } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import type { Attempt } from "../../src/save/save.ts";
import { databaseFor, engine, onceOf } from "../support/database.ts";
import { access, acme, ana, anaId, birch, catalog, idOf, member, model, now } from "./support/desk.ts";

const once = onceOf(test);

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

once(`${engine}: an action that fails leaves no gap, and two in one action follow each other`, async (t) => {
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

once(`${engine}: (S) each workspace and each collection counts for itself`, async (t) => {
  const { make, numbers } = await desk(t);
  await make(["invoice", "invoice", "receipt"]);
  await make(["invoice"], birch);
  const all = [numbers(), numbers("receipt"), numbers("invoice", birch)];
  assert.deepEqual(
    (await Promise.all(all)).map((made) => [...made.values()]),
    [[1, 2], [1], [1]],
  );
});
