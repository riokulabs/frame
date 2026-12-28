// RFC 23 rule 43: what the caller hears is cut with the rights that they have at the end.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import {
  type ActionDefinition,
  type DataErrorCode,
  defineAction,
  id,
  state,
  string,
  target,
} from "@unpublished/contracts";
import { type Change, RaisedDataError } from "@unpublished/data";
import { cutFor } from "../../src/run/answer.ts";
import { entryOf } from "../support/good-catalog.ts";
import { onlyFails } from "../support/memory-data.ts";
import { type AppOptions, appOf } from "../support/runner.ts";

const idOf = (index: number) => `0197f0c2-0000-7000-8000-${String(index).padStart(12, "0")}`;
const [open, hidden, nobodys] = [1, 2, 3].map(idOf) as [string, string, string];
const there = [
  { collection: "task", id: open, title: "for all", status: "open" },
  { collection: "task", id: hidden, title: "marked", status: "open" },
];
const isRobot = (readers: readonly Principal[]) =>
  readers.every((one) => one.kind === "system" && one.roles[0] === "robot");
/** Only the role `robot` may read what is marked. */
const shows: AppOptions["shows"] = (readers, { title }) => title !== "marked" || isRobot(readers);
const nothing = { ok: true, output: {}, hidden: true, repeated: false };
const all = (output: object) => ({ ok: true, output, hidden: false, repeated: false });
const cut = (output: object) => ({ ...all(output), hidden: true });

const action = (output: ActionDefinition["output"], run: ActionDefinition["run"], more: object = {}) =>
  defineAction("task.tell", { summary: "Tell", input: {}, output, risk: "low", run, ...more } as never);
const told = (output: ActionDefinition["output"], values: object, more: AppOptions = {}) =>
  appOf({ definitions: [action(output, async () => values as never)], there, shows, ...more }).run("task.tell", {});

test("the caller's rights cut the answer, never those of runsAs", async () => {
  const read: unknown[] = [];
  const output = { task: id("task"), status: state("task.status") };
  const reads = (record: string) =>
    action(
      output,
      async (ctx) => {
        const { title, status } = await ctx.data.task.get(record);
        read.push(title);
        return { task: record, status } as never;
      },
      { runsAs: "robot" },
    );
  // The role reads both. Ana may read only the first.
  assert.deepEqual(
    await appOf({ definitions: [reads(open)], there, shows }).run("task.tell", {}),
    all({ task: open, status: "open" }),
  );
  assert.deepEqual(await appOf({ definitions: [reads(hidden)], there, shows }).run("task.tell", {}), nothing);
  assert.deepEqual(read, ["for all", "marked"]);
});

test("with runsAs, what the action itself made is cut for the caller too", async () => {
  const make = action(
    { made: id("note") },
    async (ctx) => ({ made: (await ctx.data.note.create({ title: "marked" })).id }) as never,
    { runsAs: "robot", writes: ["note"] },
  );
  const app = appOf({ definitions: [make], shows, there });
  assert.deepEqual(await app.run("task.tell", {}), nothing);
  assert.equal(app.data.saved.length, 1);
});

test("of two IDs, only the one that the caller may read stays", async () => {
  const output = { first: id("task"), second: id("task") };
  assert.deepEqual(await told(output, { first: open, second: hidden }), cut({ first: open }));
  assert.deepEqual(await told(output, { first: open, second: open }), all({ first: open, second: open }));
});

test("an ID that nobody has, or that is one of another collection, is cut like a hidden one", async () => {
  for (const record of [hidden, nobodys]) {
    assert.deepEqual(await told({ task: id("task") }, { task: record }), nothing);
  }
  assert.deepEqual(await told({ note: id("note") }, { note: open }), nothing);
});

test("a state is shown only if it is known of which record it is", async () => {
  const status = state("task.status");
  assert.deepEqual(await told({ status }, { status: "open" }), nothing);
  assert.deepEqual(await told({ note: id("note"), status }, { note: open, status: "open" }), nothing);
  // It could be that of either.
  const two = { first: id("task"), second: id("task"), status };
  assert.deepEqual(await told(two, { first: open, second: hidden, status: "open" }), cut({ first: open }));
  assert.deepEqual(await told({ task: id("task"), status }, { status: "open" }), nothing);
});

test("a state stays out if the caller may not read its field, or if the record has another one", async () => {
  const output = { task: id("task"), status: state("task.status") };
  const values = { task: open, status: "open" };
  assert.deepEqual(await told(output, values), all(values));
  assert.deepEqual(await told(output, values, { showsField: (_, field) => field !== "status" }), cut({ task: open }));
  // What the code tells is then the state of some other record.
  const other = [{ collection: "task", id: open, title: "for all", status: "closed" }];
  assert.deepEqual(await told(output, values, { there: other }), cut({ task: open }));
});

test("a new record out of the caller's reach: no output at all, and the record is saved", async () => {
  const app = appOf({ shows, there });
  assert.deepEqual(await app.run("note.create", { title: "marked" }), nothing);
  assert.equal(app.data.saved[0]?.records[0]?.title, "marked");
});

test("(S) S-055.1 code that names another target in its input does not show the answer about the one that is hidden now", async () => {
  const other = idOf(4);
  let isMoved = false;
  const moves = action(
    { title: string() },
    async (_, input) => {
      isMoved = true;
      Object.assign(input, { task: other });
      return { title: "what only the other team may know" } as never;
    },
    { input: { task: target("task") } },
  );
  const app = appOf({
    ...{ definitions: [moves], there: [...there, { collection: "task", id: other, title: "other" }] },
    shows: (_, one) => !(isMoved && one["id"] === open),
  });
  assert.deepEqual(await app.run("task.tell", { task: open }), nothing);
});

test("the rights of the try that is saved count", async () => {
  let tries = 0;
  const app = appOf({
    ...{ collisions: 1, there, definitions: [action({ task: id("task") }, async () => ({ task: open }) as never)] },
    shows: (readers) => readers.some((one) => one.kind === "member" && one.roles.includes("reader")),
    more: {
      // The first try ends in a collision.
      principalsOf: async () => {
        tries += 1;
        return [{ kind: "member", member: "ana", roles: tries < 2 ? ["writer", "reader"] : ["writer"] }];
      },
    },
  });
  assert.deepEqual([await app.run("task.tell", {}), tries], [nothing, 2]);
});

test("an error of the database while the answer is cut ends the action, and nothing is saved", async () => {
  const lost = Object.assign(new Error("secret-text"), { code: "database.unavailable" });
  const app = appOf({
    definitions: [action({ task: id("task") }, async () => ({ task: open }) as never)],
    there,
    shows: () => {
      throw lost;
    },
  });
  const answer = await app.run("task.tell", {});
  assert.deepEqual([answer.ok, "code" in answer && answer.code], [false, "workspace.unavailable"]);
  assert.deepEqual(app.data.saved, []);
});

/** No action on a record runs yet, so these ask the function itself. */
const ticket = entryOf({
  input: { ticket: { type: "id", settings: { collection: "ticket", target: true } } },
  output: { title: string(), status: state("ticket.status") },
});
const values = { title: "marked", status: "open" };
const refusing = (code: DataErrorCode) => () => ({
  ...onlyFails,
  get: async () => Promise.reject(new RaisedDataError(code, "")),
});
const changed = (more: Partial<Change>): Change => ({
  ...{ collection: { owner: "app", id: "col_ticket" }, id: open, kind: "update", version: 2 },
  ...more,
});

test("a target that the caller may not read any more: no output at all", async () => {
  // Ana gave the ticket to a team that she is not in, so `changed` does not have it either.
  assert.deepEqual(
    await cutFor(
      ticket,
      { given: { ticket: open }, output: values },
      { changes: [], read: refusing("data.not_found") },
    ),
    { output: {}, hidden: true },
  );
});

test("the last change of the target says its state, and nothing is read for it", async () => {
  const read = () => assert.fail("read");
  const states = ["new", "open"].map((status) => changed({ after: { status } }));
  assert.deepEqual(await cutFor(ticket, { given: { ticket: open }, output: values }, { changes: states, read }), {
    output: values,
    hidden: false,
  });
  // The state did not change, or is hidden: only reading tells which.
  const changes = [changed({ after: { title: "a" } })];
  assert.deepEqual(
    await cutFor(
      ticket,
      { given: { ticket: open }, output: values },
      { changes, read: refusing("access.field_denied") },
    ),
    { output: { title: "marked" }, hidden: true },
  );
});
