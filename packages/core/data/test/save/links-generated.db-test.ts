// What a rule asks about a new or a changed record is answered before it is written (RFC 24 rules 5 to 7). Random
// conditions have to get the answer that the database gives afterwards.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Rule } from "@unpublished/access";
import { holds, type Plain } from "@unpublished/conditions";
import type { Forms, RecordValues } from "@unpublished/contracts";
import { type Session, type Table, whereOf } from "@unpublished/database";
import type { Collection } from "@unpublished/schema";
import { contentOf } from "../../src/save/content.ts";
import { loadedWithLinks } from "../../src/save/links.ts";
import type { NewRecord, NextRecord } from "../../src/save/rights.ts";
import { writeChange, writeNew } from "../../src/save/write.ts";
import { databaseFor, engine } from "../support/database.ts";
import { access, acme, begun, idOf, member, model, now } from "./support/desk.ts";

const [kim, lee] = [idOf(1), idOf(2)];
/** Nothing here compares with one. */
const { params } = access.ruleOf([member("tasker")], "task.read");
const app = (id: string) => ({ owner: "app", id });
type Random = <T>(items: readonly T[]) => T;
/** The same for the same seed, so that a failure can be repeated (mulberry32). */
function randomFrom(seed: number): Random {
  let state = seed;
  return (items) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * items.length) | 0] as (typeof items)[number];
  };
}

/** A condition about a task or a customer, with at most `depth` relations one inside the other. */
function plainFrom(random: Random, about: "task" | "customer", depth: number): Plain {
  const kind = random(["and", "or", "value", "value", "relation", "relation", "relation"]);
  if (kind === "and" || kind === "or") {
    const parts = random([[1], [1, 2]]).map(() => plainFrom(random, about, depth));
    return kind === "and" ? { and: parts } : { or: parts };
  }
  if (kind === "value" || depth === 0) {
    const values = { task: ["title a", "title b"], customer: ["name Kim", "region south"] };
    const [field, value = ""] = random(values[about]).split(" ");
    const part = { field: app(`fld_${field}`), form: "text" } as const;
    return random<Plain>([
      { ...part, op: "eq", value },
      { ...part, op: "ne", value },
      { ...part, op: "isEmpty" },
    ]);
  }
  const from = (field: string) => ({ from: { collection: app("col_task"), field: app(`fld_${field}`) } });
  const [relation, to] = random(
    about === "task"
      ? ([
          [{ to: app("fld_customer") }, "customer"],
          [{ to: app("fld_helper") }, "customer"],
          [{ to: app("fld_parent") }, "task"],
          [from("parent"), "task"],
        ] as const)
      : ([
          [from("customer"), "task"],
          [from("helper"), "task"],
        ] as const),
  );
  const inside = plainFrom(random, to, depth - 1);
  const way = { relation, collection: app(`col_${to}`) };
  return random([true, false]) ? { ...way, some: inside } : { ...way, none: inside };
}

const collection = model.collections.find(({ name }) => name === "task") as Collection;
const id = idOf(70);
const system = { id, version: 1, createdAt: now, createdBy: null, updatedAt: now, updatedBy: null };
const undo = new Error("undo");

/** Two customers and two tasks, and a function that compares the answers before and after `write`, and undoes it. */
async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  await database.transaction(acme, async (session) => {
    const { create } = begun(session, tables, { bearers: [member("tasker")] });
    await create({ id: kim, name: "Kim", region: "north" }, "customer");
    await create({ id: lee, name: "Lee", region: "south" }, "customer");
    await create({ id: idOf(60), title: "a", customer: kim, helper: lee }, "task");
    await create({ id: idOf(61), title: "b", customer: lee, parent: idOf(60) }, "task");
  });
  const table = tables.find(({ name }) => name === "task") as Table;
  const answers = new Set<string>();
  interface Case {
    readonly seed: number;
    readonly first?: (session: Session) => Promise<unknown>;
    readonly next: NextRecord;
    readonly write: (session: Session) => Promise<unknown>;
  }
  const compare = async ({ seed, first, next, write }: Case) => {
    const random = randomFrom(seed);
    const plains = Array.from({ length: 60 }, () => plainFrom(random, "task", 3));
    const work = async (session: Session) => {
      await first?.(session);
      const place = { model, tables, access, session };
      const before: boolean[] = [];
      for (const plain of plains) {
        const must = [{ must: plain, message: "" }];
        const rule: Rule = { never: false, sides: [], must, where: plain, params, namesMember: true };
        before.push(holds(plain, await loadedWithLinks(place, [member("tasker")], next, rule)));
      }
      await write(session);
      const at = { tables, collection: table.collection, name: "t" };
      const names = plains.map((_, number) => `c${number}`);
      const [row] = await session.rows(
        session.build
          .selectFrom("task as t")
          .select(({ and }) => plains.map((plain, number) => and([whereOf(at, plain, params)]).as(`c${number}`)))
          .where("t.workspace_id", "=", acme)
          .where("t.id", "=", id),
        Object.fromEntries(names.map((name): [string, keyof Forms] => [name, "boolean"])),
      );
      for (const [number, plain] of plains.entries()) {
        const after = row?.[`c${number}`] === true;
        answers.add(`${"relation" in plain} ${after}`);
        const values = next.filled.map(({ name, value }) => `${name}=${value}`);
        assert.equal(before[number], after, `${seed} ${values} ${JSON.stringify(plain)}`);
      }
      throw undo;
    };
    await assert.rejects(database.transaction(acme, work), (error) => {
      if (error !== undo) {
        throw error;
      }
      return true;
    });
  };
  return { tables, compare, answers };
}

test(`${engine}: (S) generated: a condition answers before the record is written as it does afterwards`, async (t) => {
  const { tables, compare, answers } = await desk(t);
  const contents: RecordValues[] = [
    ...[
      { title: "a", customer: kim },
      { title: "b", customer: kim, helper: kim },
      { customer: lee, helper: kim },
    ],
    ...[
      { title: "a", customer: lee, parent: idOf(61) },
      { title: "a", customer: kim, parent: idOf(60) },
    ],
    ...[
      { title: "a", customer: lee, parent: id },
      { title: "b", customer: kim, helper: lee, parent: id },
    ],
  ];
  for (const [index, content] of contents.entries()) {
    const next: NewRecord = { collection, id, system, filled: contentOf(collection, content).filled };
    await compare({ seed: index + 1, next, write: (session) => writeNew(session, tables, next) });
  }
  assert.equal(answers.size, 4); // Both answers came, with a relation and without.
});

test(`${engine}: (S) generated: a condition answers before a change is written as it does afterwards`, async (t) => {
  const { tables, compare, answers } = await desk(t);
  const random = randomFrom(7);
  const some = (parents: readonly (string | null)[]) => ({
    ...{ title: random(["a", "b", null]), customer: random([kim, lee]) },
    ...{ helper: random([kim, lee, null]), parent: random(parents) },
  });
  const parents = [idOf(60), idOf(61), id, null];
  for (let seed = 1; seed <= 12; seed += 1) {
    const [old, change] = [some(parents), some([...parents, idOf(71)])];
    const child = { title: random(["a", "b"]), customer: random([kim, lee]), helper: kim, parent: id };
    const recordOf = (values: RecordValues, own = id): NewRecord => ({
      ...{ collection, id: own, system: { ...system, id: own }, filled: contentOf(collection, values).filled },
    });
    const next: NextRecord = { ...recordOf(change), wasThere: true };
    const isGiven = (name: string) => name in change;
    await compare({
      ...{ seed, next },
      async first(session) {
        await writeNew(session, tables, recordOf(old));
        await writeNew(session, tables, recordOf(child, idOf(71)));
      },
      write: (session) =>
        writeChange(session, tables, {
          ...{ collection, id, editVersion: 2, system: { version: 2, updatedAt: now, updatedBy: null } },
          filled: next.filled.filter(({ name }) => isGiven(name)),
        }),
    });
  }
  assert.equal(answers.size, 4);
});
