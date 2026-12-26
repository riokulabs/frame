// What became of each record in a whole change, however often it was changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { collect, type RecordChange } from "../../src/history/history.ts";
import { happenedIn } from "../../src/save/happened.ts";
import { idOf, model } from "./support/desk.ts";

const ticket = model.collections.find(({ name }) => name === "ticket") ?? assert.fail("There is no ticket.");
const [title, body] = ticket.fields.filter(({ type }) => type === "string" || type === "text");
assert.ok(title && body);

type Change = readonly [kind: RecordChange["kind"], fields?: readonly (typeof title)[], part?: number];
let value = 0;
/** As one change makes them, one after another. */
function runsOf(id: string, changes: readonly Change[], from = 3) {
  const all = collect();
  for (const [index, [kind, fields = [], part = 0]] of changes.entries()) {
    const values = fields.map((field) => ({ field, old: `s3cret ${value++}`, now: `s3cret ${value++}` }));
    all.add({ collection: ticket, id, kind, version: from + index, part, fields: values });
  }
  return all.runs();
}
const words = (changes: readonly Change[]) =>
  happenedIn(model, runsOf(idOf(1), changes), [], []).map(({ name, version, changed }) => [name, version, ...changed]);

test("a change has one event for each record, by how it was before and how it is after", () => {
  const [own, other] = [title.name, body.name].sort();
  const cases: readonly (readonly [string, readonly Change[], readonly unknown[]])[] = [
    ["created", [["create", [title]]], ["ticket.created", 3, title.name]],
    [
      "created and changed",
      [
        ["create", [title]],
        ["update", [body], 1],
      ],
      ["ticket.created", 4, own, other],
    ],
    [
      "changed twice",
      [
        ["update", [body]],
        ["update", [title], 1],
      ],
      ["ticket.updated", 4, own, other],
    ],
    [
      "changed twice by one part",
      [
        ["update", [body]],
        ["update", [title]],
      ],
      ["ticket.updated", 4, own, other],
    ],
    ["deleted", [["delete"]], ["ticket.deleted", 3]],
    ["changed and deleted", [["update", [title]], ["delete"]], ["ticket.deleted", 4, title.name]],
    ["restored", [["restore"]], ["ticket.restored", 3]],
    ["restored and changed", [["restore"], ["update", [title], 1]], ["ticket.restored", 4, title.name]],
    ["deleted and restored", [["delete"], ["restore"]], ["ticket.updated", 4]],
    ["created, deleted and restored", [["create"], ["delete"], ["restore"]], ["ticket.created", 5]],
  ];
  for (const [name, changes, expected] of cases) {
    assert.deepEqual(words(changes), [expected], name);
  }
  assert.deepEqual(words([["create", [title]], ["delete"]]), [], "made and deleted again");
  assert.deepEqual(words([["update"]]), [], "saved with the same values");
  assert.deepEqual(words([["restore"], ["delete"]]), [], "restored and deleted again");
});

test("(S) the events that code named come first, in their order, then the records by their IDs, and no value is in any", () => {
  const [first, second, elsewhere] = [idOf(1), idOf(2), idOf(3)];
  const runs = [...runsOf(second, [["update", [title]]]), ...runsOf(first, [["create", [title]]])];
  const named = [
    { event: "ticket.passed", record: elsewhere, version: 7, part: 1 },
    { event: "ticket.moved", record: second, version: 3, part: 0 },
  ];
  const happened = happenedIn(model, runs, named, [{ name: "ticket.raise" }, { name: "ticket.pass" }]);
  assert.deepEqual(happened, [
    { name: "ticket.passed", record: elsewhere, version: 7, changed: [], isOfChange: false, by: "ticket.pass" },
    { name: "ticket.moved", record: second, version: 3, changed: [], isOfChange: true, by: "ticket.raise" },
    { name: "ticket.created", record: first, version: 3, changed: [title.name], isOfChange: true },
    { name: "ticket.updated", record: second, version: 3, changed: [title.name], isOfChange: true },
  ]);
  assert.doesNotMatch(JSON.stringify(happened), /s3cret/u);
});
