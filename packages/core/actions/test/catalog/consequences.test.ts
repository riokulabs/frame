import assert from "node:assert/strict";
import { test } from "node:test";
import { target } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { catalogOf, goodCatalog, least } from "../support/good-catalog.ts";

type OnDelete = Extract<Field, { type: "relation"; global: false }>["onDelete"];
const relation = (name: string, to: string, onDelete: OnDelete): Field => ({
  ...{ owner: "app", id: `fld_${name}`, name, type: "relation", target: app(`col_${to}`) },
  ...{ global: false, onDelete, required: false, unique: false },
});
// scan -> file -> message -> ticket, each with cascade. post and thread are a circle.
const linked = modelOf([
  collection("ticket", [relation("team", "team", "unlink"), relation("parent", "ticket", "cascade")]),
  collection("team", []),
  // Nothing points to it: only its ID is the same.
  collection("csat.team", [], { owner: "csat", id: "col_team" }),
  // It is reached from ticket in two ways.
  collection("file", [relation("message", "message", "cascade"), relation("ticket", "ticket", "cascade")]),
  collection("message", [relation("ticket", "ticket", "cascade"), relation("answers", "message", "unlink")], {
    mode: "append-only",
  }),
  collection("scan", [relation("file", "file", "cascade")]),
  collection("note", [relation("scan", "scan", "unlink"), relation("ticket", "ticket", "unlink")]),
  collection("bill", [relation("ticket", "ticket", "restrict"), relation("team", "team", "restrict")]),
  collection("post", [relation("thread", "thread", "cascade")]),
  collection("thread", [relation("first", "post", "cascade")]),
]);

test("S-022.3 what a delete takes along, and what an action does that writes a whole collection", () => {
  const writing = (name: string, ...writes: string[]) => ({ ...least, name, writes });
  const definitions = [
    writing("ticket.purge", "ticket"),
    writing("ticket.rename", "ticket.team"),
    writing("ticket.both", "team", "thread"),
    writing("message.add", "message"),
  ];
  const catalog = goodCatalog(linked, [{ owner: "app", definitions }]);
  const effects = Object.fromEntries(
    catalog.map(({ name, creates, changes, deletes, restores }) => [name, { creates, changes, deletes, restores }]),
  );
  const withTicket = ["file", "message", "scan", "ticket"];
  const unlinked = ["message.answers", "note.scan", "note.ticket"];
  for (const [name, expected] of Object.entries({
    "ticket.delete": { creates: [], changes: unlinked, deletes: withTicket },
    "ticket.purge": { creates: ["ticket"], changes: [...unlinked, "ticket"], deletes: withTicket },
    "ticket.rename": { creates: [], changes: ["ticket.team"], deletes: [] },
    "team.delete": { creates: [], changes: ["ticket.team"], deletes: ["team"] },
    "csat.team.delete": { creates: [], changes: [], deletes: ["csat.team"] },
    "file.delete": { creates: [], changes: ["note.scan"], deletes: ["file", "scan"] },
    "bill.delete": { creates: [], changes: [], deletes: ["bill"] },
    "post.delete": { creates: [], changes: [], deletes: ["post", "thread"] },
    "ticket.both": {
      creates: ["team", "thread"],
      changes: ["team", "thread", "ticket.team"],
      deletes: ["post", "team", "thread"],
    },
    "message.add": { creates: ["message"], changes: [], deletes: [] },
    "ticket.create": { creates: ["ticket"], changes: [], deletes: [] },
    "ticket.update": { creates: [], changes: ["ticket.parent", "ticket.team"], deletes: [] },
  })) {
    assert.deepEqual(effects[name], { ...expected, restores: [] }, name);
  }
});

test("S-054.4 a delete and a restore also change the relations to several records that point there", () => {
  const devices = { owner: "app", id: "fld_devices", name: "devices", type: "relation", many: true } as const;
  const catalog = goodCatalog(
    modelOf([
      collection("device", []),
      collection("service", [{ ...devices, target: app("col_device"), global: false, onDelete: "unlink" }]),
    ]),
  );
  for (const name of ["device.delete", "device.restore"]) {
    assert.deepEqual(catalog.find((action) => action.name === name)?.changes, ["service.devices"], name);
  }
});

test("S-049.3 the catalog says what may come back with a record, and which links", () => {
  const purge = { ...least, name: "ticket.purge", writes: ["ticket"] };
  const catalog = goodCatalog(linked, [{ owner: "app", definitions: [purge] }]);
  const restoring = catalog.filter(({ restores }) => restores.length > 0);
  assert.deepEqual(
    restoring.map(({ name, creates, changes, deletes, restores }) => [name, creates, changes, deletes, restores]),
    [
      ["bill.restore", [], [], [], ["bill"]],
      ["csat.team.restore", [], [], [], ["csat.team"]],
      ["file.restore", [], ["note.scan"], [], ["file", "scan"]],
      ["note.restore", [], [], [], ["note"]],
      ["post.restore", [], [], [], ["post", "thread"]],
      ["scan.restore", [], ["note.scan"], [], ["scan"]],
      ["team.restore", [], ["ticket.team"], [], ["team"]],
      ["thread.restore", [], [], [], ["post", "thread"]],
      [
        ...["ticket.restore", [], ["message.answers", "note.scan", "note.ticket"], []],
        ["file", "message", "scan", "ticket"],
      ],
    ],
  );
  // `message` is append-only. A record of it comes back only along with its ticket.
  assert.ok(!catalog.some(({ name }) => name === "message.restore"));
});

test("S-022.1 every action of a global collection is marked and never low, and no other is marked", () => {
  const catalog = catalogOf(
    { ...least, name: "plan.reprice", input: { plan: target("plan") }, writes: ["plan"] },
    { ...least, name: "ticket.export" },
  );
  const ofGlobal = catalog.filter(({ name }) => name.startsWith("plan."));
  assert.deepEqual(
    ofGlobal.map(({ name, source, systemWorkspaceOnly, risk }) => [name, source, systemWorkspaceOnly, risk]),
    [
      ["plan.create", "collection", true, "risky"],
      ["plan.delete", "collection", true, "risky"],
      ["plan.reprice", "code", true, "risky"],
      ["plan.restore", "collection", true, "risky"],
      ["plan.update", "collection", true, "risky"],
      ["plan.withdraw", "transition", true, "risky"],
    ],
  );
  const others = catalog.filter((action) => !ofGlobal.includes(action));
  assert.deepEqual([...new Set(others.map(({ source }) => source))].sort(), ["code", "collection", "transition"]);
  assert.ok(others.every(({ systemWorkspaceOnly }) => !systemWorkspaceOnly));
});
