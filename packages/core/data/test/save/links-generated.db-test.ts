// What a rule asks about a new record is answered before it is written (RFC 24 rules 6 and 7). Random conditions have to
// get the answer that the database gives afterwards.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rule } from "@unpublished/access";
import { holds, type Plain } from "@unpublished/conditions";
import type { Forms, RecordValues } from "@unpublished/contracts";
import { type Session, type Table, whereOf } from "@unpublished/database";
import type { Collection } from "@unpublished/schema";
import { contentOf } from "../../src/save/content.ts";
import { loadedWithLinks } from "../../src/save/links.ts";
import type { NewRecord } from "../../src/save/rights.ts";
import { writeNew } from "../../src/save/write.ts";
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

test(`${engine}: (S) generated: a condition answers before the record is written as it does afterwards`, async (t) => {
  const { database, tables } = await databaseFor(t, model);
  await database.transaction(acme, async (session) => {
    const { create } = begun(session, tables, { bearers: [member("tasker")] });
    await create({ id: kim, name: "Kim", region: "north" }, "customer");
    await create({ id: lee, name: "Lee", region: "south" }, "customer");
    await create({ id: idOf(60), title: "a", customer: kim, helper: lee }, "task");
    await create({ id: idOf(61), title: "b", customer: lee, parent: idOf(60) }, "task");
  });
  const collection = model.collections.find(({ name }) => name === "task") as Collection;
  const table = tables.find(({ name }) => name === "task") as Table;
  const id = idOf(70);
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
  const answers = new Set<string>();
  for (const [index, content] of contents.entries()) {
    const random = randomFrom(index + 1);
    const system = { id, version: 1, createdAt: now, createdBy: null, updatedAt: now, updatedBy: null };
    const record: NewRecord = { collection, id, system, filled: contentOf(collection, content).filled };
    const plains = Array.from({ length: 60 }, () => plainFrom(random, "task", 3));
    const undo = new Error("undo");
    const work = async (session: Session) => {
      const place = { model, tables, access, session };
      const before: boolean[] = [];
      for (const plain of plains) {
        const rule: Rule = { never: false, sides: [], must: [{ must: plain, message: "" }], where: plain, params };
        before.push(holds(plain, await loadedWithLinks(place, [member("tasker")], record, rule)));
      }
      await writeNew(session, tables, record);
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
        assert.equal(before[number], after, `${JSON.stringify(content)} ${JSON.stringify(plain)}`);
      }
      throw undo;
    };
    await assert.rejects(database.transaction(acme, work), (error) => {
      if (error !== undo) {
        throw error;
      }
      return true;
    });
  }
  assert.equal(answers.size, 4); // Both answers came, with a relation and without.
});
