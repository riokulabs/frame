// RFC 24 rules 5 to 7, 48 and 57 on a server: a new record points to another one only if each who makes it may read that.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Session } from "@unpublished/database";
import { type ChangePart, DataError, type Save } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import { type Acting, acme, begun, birch, idOf, member, model } from "./support/desk.ts";
import { everythingIn } from "./support/everything.ts";
import { provenIn } from "./support/proven.ts";
import { somebodyElse } from "./support/somebody-else.ts";

const [kim, lee, blocked, deleted, unknown, theirs] = [1, 2, 3, 4, 5, 6].map(idOf) as [
  ...[string, string, string],
  ...[string, string, string],
];
type Meanwhile = () => Promise<unknown>;
const nowhere = idOf(7);
/** RFC 28 rule 5 makes the name. */
const foldTable = "sys_fold1_task_6da6a892ca";
const by = (...roles: string[]): Acting => ({ bearers: roles.map((role) => member(role)) });
const fromCode: Acting = { part: { name: "task.import" } };

/** Kim in the north, Lee in the south. `sent` has every statement of the actions. */
async function desk(t: TestContext) {
  const { database, tables, options } = await databaseFor(t, model);
  const { remove, move } = await somebodyElse(t, options);
  const sent: string[] = [];
  const addAll = (workspace: string, rows: readonly (readonly [string, string, string | null])[]) =>
    database.transaction(workspace, async (session) => {
      for (const [id, name, region] of rows) {
        await begun(session, tables).create({ id, name, region }, "customer");
      }
    });
  await addAll(acme, [
    [kim, "Kim", "north"],
    [lee, "Lee", "south"],
    [blocked, "blocked", "north"],
    [deleted, "Gone", "north"],
    [nowhere, "Max", null],
  ]);
  await addAll(birch, [[theirs, "Theirs", "north"]]);
  await remove(deleted);
  let actions = 0;
  /** One action, with IDs of its own. `before` runs once, before the first row is written, and `later` after the look. */
  const make = (
    values: object,
    acting: Acting = {},
    before: Meanwhile = async () => {},
    later: Meanwhile = async () => {},
  ) => {
    actions += 1;
    const own = {
      ...by("tasker"),
      part: { name: "task.create" },
      head: { id: idOf(900 + actions) },
      from: 1000 + actions,
      ...acting,
    };
    return database.transaction(acme, async (session) => {
      let isFirst = true;
      let isLook = true;
      const rows: Session["rows"] = async (query, shape) => {
        sent.push(query.compile().sql);
        const answer = await session.rows(query, shape);
        if (isLook) {
          isLook = false;
          await later();
        }
        return answer;
      };
      const run: Session["run"] = async (query) => {
        if (isFirst) {
          isFirst = false;
          await before();
        }
        return session.run(query);
      };
      const { save, create } = begun({ ...session, rows, run }, tables, own);
      const answer = await create(values, "task");
      await save.end([]);
      return answer;
    });
  };
  return { database, tables, make, remove, move, sent, everything: () => everythingIn(database, tables) };
}

const refusedWith =
  (code: string, message: string, fields: readonly string[] = []) =>
  (error: unknown) => {
    assert.ok(error instanceof DataError, String(error));
    assert.deepEqual([error.code, error.message, error.fields], [code, message, fields]);
    assert.doesNotMatch(inspect(error, { depth: 9 }), /north|south|Lee|019b0000/);
    return true;
  };
const notFound = (...fields: string[]) => refusedWith("data.not_found", "There is no such record.", fields);
const denied = refusedWith("access.denied", "You may not do this.");

test(`${engine}: a task for a customer is saved with the ID of the customer, who does not change`, async (t) => {
  const { make, everything } = await desk(t);
  const before = await everything();
  const { id } = await make({ title: "Call", customer: kim, helper: lee });
  const {
    task,
    [foldTable]: folds,
    sys_record: records,
    sys_commit: commits,
    changes = [],
    ...others
  } = provenIn(await everything());
  const { task: _task, [foldTable]: _folds, sys_record: oldRecords = [], sys_commit: oldCommits = [], ...old } = before;
  const { changes: oldChanges = [], ...oldOthers } = provenIn(old);
  assert.deepEqual(others, oldOthers);
  const links = { "app.fld_title": [null, "Call"], "app.fld_customer": [null, kim], "app.fld_helper": [null, lee] };
  const added = changes.filter(({ record }) => record === id).map(({ kind, values }) => [kind, values]);
  assert.deepEqual([added, changes.length], [[["create", links]], oldChanges.length + 1]);
  assert.deepEqual([records?.length, commits?.length], [oldRecords.length + 1, oldCommits.length + 1]);
  assert.deepEqual(folds, [{ workspace_id: acme, id, title: "call" }]);
  const [row] = task as Record<string, unknown>[];
  assert.deepEqual([row?.id, row?.customer_id, row?.helper_id, row?.parent_id], [id, kim, lee, null]);
});

test(`${engine}: (S) a customer who is hidden, deleted, unknown or of another workspace gives one answer`, async (t) => {
  const { make, everything } = await desk(t);
  const before = await everything();
  for (const acting of [by("tasker-in-north"), { ...fromCode, ...by("tasker-in-north") }]) {
    for (const id of [lee, deleted, unknown, theirs]) {
      await assert.rejects(make({ customer: id }, acting), notFound("customer"), id);
      await assert.rejects(make({ customer: kim, helper: id }, acting), notFound("helper"), id);
    }
    await assert.rejects(make({ customer: lee, helper: unknown }, acting), notFound("customer", "helper"));
  }
  assert.deepEqual(await everything(), before);
});

test(`${engine}: (S) each of several who ask has to be allowed to read the customer`, async (t) => {
  const { make, everything } = await desk(t);
  const before = await everything();
  for (const roles of [
    ["tasker", "tasker-in-north"],
    ["tasker-in-north", "tasker"],
  ]) {
    for (const acting of [by(...roles), { ...fromCode, ...by(...roles) }]) {
      await assert.rejects(make({ customer: lee }, acting), notFound("customer"));
      // No rule asks about the helper.
      await assert.rejects(make({ customer: kim, helper: lee }, acting), notFound("helper"));
    }
  }
  // The definition of the action takes the place of the right to write, and not of the right to read.
  await assert.rejects(make({ customer: kim }, { ...fromCode, ...by("tasker", "reader") }), notFound("customer"));
  assert.deepEqual(await everything(), before);
  await make({ customer: kim }, by("tasker", "tasker-in-north"));
});

test(`${engine}: (S) a customer who is hidden or deleted after the first look gives the same answer`, async (t) => {
  const { make, move, remove, everything } = await desk(t);
  const { task, sys_commit: commits } = await everything();
  await move(kim, "south");
  await assert.rejects(make({ customer: kim }, by("tasker-in-north")), notFound("customer"));
  await move(kim, "north");
  const inNorth = by("tasker-in-north");
  await assert.rejects(
    make({ customer: kim }, inNorth, undefined, () => move(kim, "south")),
    notFound("customer"),
  );
  await move(kim, "north");
  // Deleted between the look inside the transaction and the row of the task: only the foreign key can tell.
  await assert.rejects(
    make({ customer: kim }, by("tasker-in-north"), () => remove(kim)),
    notFound("customer"),
  );
  const after = await everything();
  assert.deepEqual([after.task, after.sys_commit], [task, commits]);
});

test(`${engine}: (S) a right and a restriction can go by the customer`, async (t) => {
  const { make, everything } = await desk(t);
  const before = await everything();
  await assert.rejects(make({ customer: lee }, by("tasker-for-north")), denied);
  await assert.rejects(make({ customer: lee }, by("tasker", "tasker-for-north")), denied);
  await assert.rejects(make({ customer: nowhere }, by("tasker-for-north")), denied);
  await assert.rejects(make({ customer: lee, helper: unknown }, by("tasker-for-north")), notFound("helper"));
  const restricted = refusedWith("access.restricted", "This customer gets no new tasks.");
  for (const acting of [{}, by("tasker-for-north"), fromCode]) {
    await assert.rejects(make({ customer: blocked }, acting), restricted);
  }
  await assert.rejects(
    make({ customer: kim, helper: lee }, by("tasker-without-helper")),
    refusedWith("access.field_denied", "You may not write this field.", ["helper"]),
  );
  assert.deepEqual(await everything(), before);
  await make({ customer: kim }, by("tasker-for-north"));
});

test(`${engine}: rule 7: nothing points to a new record yet, and no statement asks for it`, async (t) => {
  const { make, sent } = await desk(t);
  await assert.rejects(make({ title: "a", customer: kim }, by("tasker-of-parents")), denied);
  // Whether Kim can be read, and what the restriction asks about Kim.
  assert.equal(sent.length, 2, sent.join("\n"));
  // It points to itself, and its title is set.
  const own = { id: idOf(50), title: "a", customer: kim, parent: idOf(50) };
  await assert.rejects(make({ ...own, title: null }, by("tasker-of-parents")), denied);
  await assert.rejects(make(own, by("tasker-in-north")), notFound("parent"));
  await make(own, by("tasker-of-parents"));
});

test(`${engine}: rule 7: a record that points to itself is decided in memory`, async (t) => {
  const { make, sent, everything } = await desk(t);
  const own = (id: string, title: string) => ({ id, title, customer: kim, parent: id });
  await assert.rejects(make(own(idOf(50), "low"), by("tasker-below-top")), denied);
  sent.length = 0;
  await make(own(idOf(51), "top"), by("tasker-below-top"));
  assert.equal(sent.filter((one) => /from .task. /.test(one)).length, 0, sent.join("\n"));
  // The other one is there now.
  await make({ title: "low", customer: kim, parent: idOf(51) }, by("tasker-below-top"));
  assert.equal((await everything()).task?.length, 2);
});

test(`${engine}: (S) the customer has the new task too when a rule asks for the tasks of the customer`, async (t) => {
  const { make } = await desk(t);
  await make({ title: "calm", customer: kim }, by("tasker-of-calm"));
  await assert.rejects(make({ title: "urgent", customer: kim }, by("tasker-of-calm")), denied);
  await make({ title: "urgent", customer: lee });
  await assert.rejects(make({ title: "calm", customer: lee }, by("tasker-of-calm")), denied);
});

test(`${engine}: rule 57: what somebody got for a hidden customer counts as not given`, async (t) => {
  const { make, everything } = await desk(t);
  const hidden = { unavailable: true };
  await make({ customer: kim, helper: hidden }, by("tasker-without-helper"));
  const [row] = (await everything()).task as Record<string, unknown>[];
  assert.equal(row?.helper_id, null);
  const invalid = (fields: string[]) => ({ code: "input.invalid", fields });
  for (const acting of [{}, fromCode]) {
    await assert.rejects(make({ customer: hidden }, acting), invalid(["customer"]));
    await assert.rejects(make({ customer: null }, acting), invalid(["customer"]));
    const wrong = { customer: "marked", helper: { id: kim }, parent: { ...hidden, id: kim } };
    await assert.rejects(make(wrong, acting), invalid(["customer", "helper", "parent"]));
  }
});

test(`${engine}: (S) who asks sees the new task only if the record itself can say that they may`, async (t) => {
  const { database, tables } = await desk(t);
  await database.transaction(acme, async (session) => {
    const { save, create } = begun(session, tables, by("tasker"));
    const { id } = await create({ title: "Call", customer: kim }, "task");
    const seen = (role: string) => save.changed([member(role)]).map(({ after }) => after);
    // Nobody has asked yet whether the target may be read.
    const after = { title: "Call", customer: { unavailable: true }, helper: null, parent: null };
    assert.deepEqual(seen("tasker"), [after]);
    // Here only the database can say so, and it has the record by now.
    assert.deepEqual(seen("reader-in-north"), []);
    const read = save.part({ name: "task.create", by: { kind: "system", role: "x" } }, [member("reader-in-north")]);
    assert.equal((await read.data("task").get(id)).title, "Call");
  });
});

test(`${engine}: (S) a link of the input is looked up once, and any other one when it is saved`, async (t) => {
  const { database, tables } = await desk(t);
  const { bearers = [] } = by("tasker");
  const asked = { name: "task.create", asked: true } as const;
  const ofKim = { collection: "customer", id: kim, readers: bearers, isSent: true } as const;
  let actions = 0;
  /** How often the server is asked whether they may read the customer. What a rule asks about the customer is another question. */
  const looks = (
    named: Parameters<Save["load"]>[0],
    {
      part = asked,
      customer = kim,
      between,
    }: { part?: ChangePart; customer?: string; between?: (save: Save) => void } = {},
  ) => {
    actions += 1;
    const ids = { head: { id: idOf(900 + actions) }, from: 1000 + 10 * actions };
    return database.transaction(acme, async (session) => {
      let count = 0;
      const rows: Session["rows"] = (query, shape) => {
        count += /version. from .customer. /u.test(query.compile().sql) ? 1 : 0;
        return session.rows(query, shape);
      };
      const { save, create } = begun({ ...session, rows }, tables, { bearers, part, ...ids });
      await save.load(named);
      between?.(save);
      await create({ title: "Call", customer }, "task");
      await save.end([]);
      return count;
    });
  };
  const { isSent: _, ...brought } = ofKim;
  const ofRole = { ...ofKim, readers: [{ kind: "system", roles: ["tasker"] }] } as const;
  const counts = {
    "the input names it": await looks([ofKim]),
    "a hook brought it in": await looks([brought]),
    "it is another one": await looks([ofKim], { customer: lee }),
    "a role has looked, and not whoever saves it": await looks([ofRole]),
    "code saves it": await looks([ofKim], { part: { name: "task.import" } }),
    "code ran since": await looks([ofKim], { between: (save) => save.part({ name: "task.check" }, bearers) }),
  };
  assert.deepEqual(counts, {
    "the input names it": 1,
    "a hook brought it in": 2,
    "it is another one": 2,
    "a role has looked, and not whoever saves it": 2,
    "code saves it": 2,
    "code ran since": 2,
  });
});
