import assert from "node:assert/strict";
import { test } from "node:test";
import { type CatalogAction, defineAction, id, target } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { inputChecker } from "../../src/input/input.ts";
import { bearersOf, namesIn } from "../../src/run/names.ts";
import type { MemoryOptions } from "../support/memory-data.ts";
import { appOf, codeOf, tom } from "../support/runner.ts";

const idOf = (index: number) => `0197f0c2-0000-7000-8000-${String(index).padStart(12, "0")}`;
const [open, hidden, deleted, nobodys] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
/** It is there, but only among the tasks. */
const ofTask = idOf(5);
type Holds = NonNullable<MemoryOptions["holds"]>;
/** Ana may read `open`, and only the role `robot` may read `hidden`. The others are not there for anybody. */
const holds: Holds = ({ collection, id: record, readers }) =>
  record === open ||
  (record === ofTask && collection === "task") ||
  (record === hidden && readers.every((one) => one.kind === "system" && one.roles[0] === "robot"));

let runs = 0;
const run = async () => {
  runs += 1;
  return {};
};
const least = { summary: "Test", output: {}, risk: "low", run } as const;
const link = defineAction("note.link", { ...least, input: { a: id("note"), b: id("task"), c: id("task") } });
const asRobot = defineAction("note.robot", {
  ...{ ...least, runsAs: "robot" },
  input: { own: id("task"), role: id("task", { asRole: true }) },
});
const notFound = (fields: string[], places = fields) => ({
  ...{
    ok: false,
    code: "data.not_found",
    message: `There is no such record, or you may not see it: ${places.join(", ")}.`,
    fields,
  },
});

test("whoever names a record that they may not read hears the same as for one that nobody has (rule 12)", async () => {
  const app = appOf({ definitions: [link], holds });
  runs = 0;
  for (const record of [hidden, deleted, nobodys, ofTask]) {
    assert.deepEqual(await app.run("note.link", { a: record }), notFound(["a"]));
    assert.deepEqual(
      await app.run("note.link", { a: record, b: open, c: record }),
      notFound(record === ofTask ? ["a"] : ["a", "c"]),
    );
    assert.deepEqual(await app.run("note.link", { a: record }, { asker: tom }), {
      ...{ ok: false, code: "access.denied", message: "You may not do this." },
    });
  }
  assert.deepEqual([runs, app.data.begun, app.reports], [0, 0, []]);
  assert.equal((await app.run("note.link", { a: open, b: open })).ok, true);
  assert.equal((await app.run("note.link", {})).ok, true);
  assert.equal(runs, 2);
});

test("each entry of a list is a name, also of `add` and `remove` (rule 11)", async () => {
  // No app can write a field for several yet, so this entry of the catalog is changed by hand.
  const { actions } = appOf({ definitions: [link] });
  const catalog = actions.catalog.map((action) =>
    action.name === "note.link"
      ? { ...action, input: { a: { ...action.input.a, settings: { collection: "note", many: true } } } }
      : action,
  ) as CatalogAction[];
  const answerOf = async (input: object) => {
    const riskOf = () => ({ ok: true, level: "low", failed: false }) as const; // The real one has the old entry.
    const several = { ...actions, catalog, riskOf, checkInput: inputChecker(catalog) };
    const app = appOf({ definitions: [link], holds, more: { actions: several } });
    return app.run("note.link", input);
  };
  runs = 0;
  for (const record of [hidden, deleted, nobodys, ofTask]) {
    assert.deepEqual(await answerOf({ a: [open, record] }), notFound(["a"], ["a[1]"]));
  }
  assert.equal(runs, 0);
  assert.equal((await answerOf({ a: [open] })).ok, true);

  // Only an action on a record takes these, and none of them runs yet.
  const [action] = catalog.filter(({ name }) => name === "note.link");
  assert.ok(action);
  const names = namesIn(action, { a: { add: [open, hidden], remove: [nobodys] } });
  assert.deepEqual(
    names.map(({ place, field, collection, id: record }) => [place, field, collection, record]),
    [
      ["a.add[0]", "a", "note", open],
      ["a.add[1]", "a", "note", hidden],
      ["a.remove[0]", "a", "note", nobodys],
    ],
  );
});

test("a record that is hidden after the first look gives the same answer, and nothing is saved (rule 15)", async () => {
  let looks = 0;
  const app = appOf({
    definitions: [link],
    holds: (record) => {
      looks += 1;
      return looks <= 2 || holds(record); // Both are there the first time.
    },
  });
  runs = 0;
  assert.deepEqual(await app.run("note.link", { a: open, b: hidden }), notFound(["b"]));
  assert.deepEqual([runs, app.data.begun, app.data.saved], [0, 1, []]);

  // It was gone for a moment only, so nobody can say any more which one it was.
  looks = 0;
  const back = appOf({
    definitions: [link],
    holds: () => {
      looks += 1;
      return looks !== 2;
    },
  });
  assert.deepEqual(await back.run("note.link", { a: open }), {
    ...{ ok: false, code: "data.not_found", message: "There is no such record, or you may not see it." },
  });
  assert.equal(runs, 0);
});

test("with runsAs the right to read is that of whoever asks, but for a field with asRole (rule 13)", async () => {
  const app = appOf({ definitions: [asRobot], holds });
  assert.equal((await app.run("note.robot", { role: hidden, own: open })).ok, true);
  assert.deepEqual(await app.run("note.robot", { own: hidden }), notFound(["own"]));
  assert.deepEqual(await app.run("note.robot", { role: deleted }), notFound(["role"]));

  // The same once more in the transaction.
  let looks = 0;
  const later = appOf({
    definitions: [asRobot],
    holds: (record) => {
      looks += 1;
      return looks === 1 || holds(record);
    },
  });
  assert.deepEqual(await later.run("note.robot", { own: hidden }), notFound(["own"]));
});

test("a hidden record is the answer before the risk is worked out (rule 7)", async () => {
  let asked = 0;
  const risk = () => {
    asked += 1;
    return "forbidden" as const;
  };
  const app = appOf({ definitions: [defineAction("note.risk", { ...least, input: { a: id("note") }, risk })], holds });
  assert.equal(codeOf(await app.run("note.risk", { a: hidden })), "data.not_found");
  assert.equal(asked, 0);
  assert.equal(codeOf(await app.run("note.risk", { a: open })), "action.forbidden");
});

const close = defineAction("note.close", {
  ...{ ...least, runsAs: "robot" },
  input: { note: target("note"), other: id("note", { asRole: true }) },
});

test("the target of an action from code is locked whatever version its caller sends, because code never compares it", async () => {
  const rename = defineAction("note.rename", { ...least, input: { note: target("note") }, writes: ["note.title"] });
  const there = [{ collection: "note", id: open, version: 5 }];
  const app = appOf({ definitions: [rename], there });
  assert.equal((await app.run("note.rename", { note: open, version: 1 })).ok, true);
  assert.deepEqual(app.data.loaded, [undefined]);
});

test("(S) the right to an action holds for its target with the rights of whoever asks, also with runsAs (rule 6)", async () => {
  const seen: unknown[] = [];
  for (const [code, message] of [
    ["access.denied", "You may not do this."],
    ["access.restricted", "A note in the archive stays closed."],
  ] as const) {
    const refuseOn: MemoryOptions["refuseOn"] = (record, action) => {
      seen.push([record, action]);
      return record === open ? new RaisedDataError(code, message) : undefined;
    };
    const there = [open, hidden].map((record) => ({ collection: "note", id: record }));
    const app = appOf({ definitions: [close], there, refuseOn });
    runs = 0;
    assert.deepEqual(await app.run("note.close", { note: open, other: hidden }), { ok: false, code, message });
    assert.deepEqual([runs, app.data.saved, app.reports], [0, [], []]);
    assert.equal((await app.run("note.close", { note: hidden, other: open })).ok, true);
    assert.equal(runs, 1);
  }
  const askers = [{ kind: "member", member: "ana", roles: ["writer"] }];
  const once = [open, hidden].map((record) => [record, { name: "note.close", askers }]);
  assert.deepEqual(seen, [...once, ...once]); // Never for the field that is not the target.
});

test("(S) the action of a route of a plugin counts the rights of both, and nobody's if nobody asks any more", () => {
  const asking = [{ kind: "member", member: "m1", roles: ["agent"] }] as const;
  const [plugin, robot] = ["survey.system", "robot"].map((role) => ({ kind: "system", roles: [role] }));
  assert.deepEqual(bearersOf({ heldTo: "survey.system" }, asking), [...asking, plugin]);
  assert.deepEqual(bearersOf({ heldTo: "survey.system" }, []), []);
  assert.deepEqual(bearersOf({ runsAs: "robot", heldTo: "survey.system" }, asking), [robot]);
  assert.deepEqual(bearersOf({}, asking), asking);
});
