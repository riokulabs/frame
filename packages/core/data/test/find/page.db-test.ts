// A list by ID, as each who asks may see it (RFC 27 rules 1, 5, 11, 12, 14, 19 and 43).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FoundRecord } from "@unpublished/contracts";
import { type Database, DatabaseError, type Session, stored } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, agent, birch, desk, idOf, member, numbersOf, reads } from "./support/desk.ts";

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const denied = {
  ...{ name: "Error", code: "access.denied", fields: [] },
  message: "There is no such collection, or you may not read it.",
};
/** A database that nobody may reach. */
const unreachable = {
  read: () => assert.fail("Something reached the server."),
  transaction: () => assert.fail("Something reached the server."),
} as unknown as Database;
const titles = (records: readonly FoundRecord[]) => records.map(({ title }) => title);

test(`${engine}: RFC 27 rules 12 and 19: hidden records are left out before the page is cut`, async (t) => {
  const { find, saveIn } = await desk(t, { agent: [reads(["title"], "red")] });
  const hidden = [3, 10, 20, 28];
  const rows = range(1, 30).map((number) => [number, { team: hidden.includes(number) ? "blue" : "red" }] as const);
  await saveIn(acme, rows.toReversed());
  const first = await find([member("agent")]);
  assert.deepEqual(numbersOf(first.records), [
    ...[1, 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19],
    ...[21, 22, 23, 24, 25, 26, 27, 29],
  ]);
  assert.deepEqual([first.more, Object.keys(first).toSorted()], [true, ["more", "records"]]);
  const second = await find([member("agent")], { offset: 25 });
  assert.deepEqual([numbersOf(second.records), second.more], [[30], false]);
  const exact = await find([member("agent")], { limit: 26 });
  assert.deepEqual([exact.records.length, exact.more], [26, false]);
  assert.deepEqual(await find([member("agent")], { offset: 26 }), { records: [], more: false });
});

test(`${engine}: RFC 27 rule 11: who may read nothing hears one answer, and nothing reaches the server`, async (t) => {
  const { find, saveIn } = await desk(t, { agent: [reads(["title"])], other: [] });
  await saveIn(acme, [[1, { title: "Printer" }]]);
  const at = { at: unreachable };
  for (const bearers of [[], [member()], [member("other")], [member("nobody")], [member("agent"), member()]]) {
    await assert.rejects(find(bearers, {}, at), denied);
    // A fault of the question would tell that there is such a collection.
    await assert.rejects(find(bearers, { select: ["nothing"], limit: 0 }, at), denied);
    await assert.rejects(find(bearers, { sort: ["title"] }, at), denied);
  }
  await assert.rejects(find([member("agent")], { from: "invoice" }, at), denied);
  await assert.rejects(find([member("agent")], { from: "customer" }, at), denied);
  assert.deepEqual(titles((await find([member("agent")])).records), ["Printer"]);
});

test(`${engine}: RFC 27 rule 14: a field that a grant covers on some records is named on the others`, async (t) => {
  const { find, saveIn } = await desk(t, {
    agent: [reads(["title"]), reads(["title", "secret"], "red"), reads(["urgent"], "blue")],
  });
  await saveIn(acme, [
    [1, { title: "One", team: "red", secret: "mine", urgent: true }],
    [2, { title: "Two", team: "blue", secret: "hidden value", urgent: true }],
    [3, { title: "Three", team: null, secret: "hidden value", urgent: true }],
  ]);
  const always = { version: 1, title: undefined };
  const { records } = await find([member("agent")], { select: ["title", "secret", "urgent", "fee"] });
  assert.deepEqual(records, [
    { ...always, id: idOf(1), title: "One", secret: "mine", restricted: ["urgent", "fee"] },
    { ...always, id: idOf(2), title: "Two", urgent: true, restricted: ["secret", "fee"] },
    { ...always, id: idOf(3), title: "Three", restricted: ["secret", "urgent", "fee"] },
  ]);
  const all = await find([member("agent")]);
  assert.equal(JSON.stringify(all).includes("hidden value"), false);
  assert.deepEqual(all.records[1]?.restricted, ["team", "secret", "fee", "shift", "visit", "status", "customer"]);
});

test(`${engine}: RFC 27 rules 11, 12 and 14: an agent and its person each have to be allowed`, async (t) => {
  const { find, saveIn } = await desk(t, {
    person: [reads(["title"], "red"), reads(["title", "secret"], "green"), reads(["title", "secret"], "white")],
    helper: [reads(["title", "secret"], "blue"), reads(["title"], "green"), reads(["title", "secret"], "white")],
  });
  const teams = ["red", "blue", "green", "white"];
  await saveIn(
    acme,
    teams.map((team, index) => [index + 1, { title: team, team, secret: `of ${team}` }] as const),
  );
  const seen = [
    { id: idOf(3), version: 1, title: "green", restricted: ["secret"] },
    { id: idOf(4), version: 1, title: "white", secret: "of white" },
  ];
  const question = { select: ["title", "secret"] };
  assert.deepEqual((await find([agent(["helper"], ["person"])], question)).records, seen);
  assert.deepEqual((await find([member("person"), member("helper")], question)).records, seen);
  assert.deepEqual(titles((await find([member("person")], question)).records), ["red", "green", "white"]);
});

test(`${engine}: RFC 27 rule 12: of two records with the same ID, only that of the own workspace comes`, async (t) => {
  const { find, saveIn } = await desk(t, { agent: [reads(["title"])] });
  await saveIn(acme, [[1, { title: "of acme" }]]);
  await saveIn(birch, [
    [1, { title: "of birch" }],
    [2, { title: "also of birch" }],
  ]);
  assert.deepEqual(titles((await find([member("agent")])).records), ["of acme"]);
  const there = await find([member("agent")], {}, { workspace: birch });
  assert.deepEqual(titles(there.records), ["of birch", "also of birch"]);
});

test(`${engine}: RFC 27 rule 43: in a transaction, the list has what was saved in it`, async (t) => {
  const { database, find, save } = await desk(t, { agent: [reads(["title"])] });
  const [saved, seen] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const inside = database.transaction(acme, async (session) => {
    await save(session, [[1, { title: "new" }]]);
    assert.deepEqual(titles((await find([member("agent")], {}, { at: session })).records), ["new"]);
    await assert.rejects(find([member("agent")], {}, { at: session, workspace: birch }), TypeError);
    saved.resolve();
    await seen.promise;
  });
  try {
    await Promise.race([saved.promise, inside]);
    // Asked from outside, while the transaction is still open.
    assert.deepEqual((await find([member("agent")])).records, []);
  } finally {
    seen.resolve();
    await inside;
  }
});

test(`${engine}: S-052.2: a database that fails gives an error, and never an empty list`, async (t) => {
  const { database, find } = await desk(t, { agent: [reads(["title"])] });
  const failing = (code: string) =>
    ({ read: () => Promise.reject(new DatabaseError(code as DatabaseError["code"], "of the server")) }) as never;
  for (const [code, known] of [
    ["database.unavailable", "workspace.unavailable"],
    ["database.busy", "system.busy"],
    ["database.conflict", "system.busy"],
  ] as const) {
    await assert.rejects(find([member("agent")], {}, { at: failing(code) }), (error: Error & { code?: string }) => {
      assert.deepEqual([error.code, error.message.includes("of the server")], [known, false]);
      return true;
    });
  }
  await assert.rejects(find([member("agent")], {}, { at: failing("database.failed") }), { code: "database.failed" });
  await database.close();
  await assert.rejects(find([member("agent")]));
});

/** The server counts 200 to the power of 4, so it needs far longer than it gets here. */
const slow = ({ build, rows, workspaceId }: Session) =>
  rows(
    build
      .selectFrom(["customer as a", "customer as b", "customer as c", "customer as d"])
      .select(({ fn }) => fn.countAll().as("all"))
      .where("a.workspace_id", "=", workspaceId)
      .where("b.workspace_id", "=", workspaceId)
      .where("c.workspace_id", "=", workspaceId)
      .where("d.workspace_id", "=", workspaceId),
    { all: "integer" },
  );

test(`${engine}: RFC 27 rule 42: a question that the server ends because of its time is too slow`, async (t) => {
  const { database, find, saveIn } = await desk(t, { agent: [reads(["title"])] });
  await saveIn(
    acme,
    range(1, 200).map((number) => [number, { name: "Mia" }]),
    "customer",
  );
  const at: Database = {
    ...database,
    read: (workspace, run) =>
      database.read(workspace, async (session) => slow(session).then(() => run(session)), { statementMs: 100 }),
  };
  await assert.rejects(find([member("agent")], {}, { at }), {
    ...{ name: "Error", code: "data.query_too_slow", fields: [] },
    message: "This question took longer than 5 seconds.",
  });
});

test(`${engine}: RFC 27 rules 1 and 5: all faults at once, and what is not there yet is refused`, async (t) => {
  const { find } = await desk(t, { agent: [reads(["title"])] });
  const at = { at: unreachable };
  const wrong = { select: ["nothing"], limit: 0 };
  await assert.rejects(find([member("agent")], wrong, at), { code: "input.invalid", fields: ["select[0]", "limit"] });
  await assert.rejects(find([member("agent")], { limit: 201 }, at), { code: "data.query_too_large" });
  await assert.rejects(find([member("agent")], { from: undefined }, at), { code: "input.invalid" });
  for (const [name, value] of Object.entries({
    ...{ sort: ["urgent"], include: { customer: {} } },
    ...{ count: "exact", after: "a", strong: true },
  })) {
    await assert.rejects(find([member("agent")], { [name]: value }, at), new RegExp(`yet: ${name}\\.`, "u"));
  }
});

test(`${engine}: RFC 14 rule 45: each value comes in the form in which it is given`, async (t) => {
  const fields = ["title", "urgent", "fee", "shift", "visit", "status", "customer"];
  const { find, saveIn } = await desk(t, { agent: [reads(fields)] });
  const [start, end] = ["2026-12-23T08:00:00.000Z", "2026-12-23T16:30:00.500Z"];
  await saveIn(acme, [
    [
      1,
      {
        ...{ title: "é ", urgent: false, fee_amount: stored("decimal", "7.50"), fee_currency: "EUR" },
        ...{ shift_start: stored("datetime", start), shift_end: stored("datetime", end) },
        visit_local: stored("localDatetime", "2026-12-24T09:00:00"),
        ...{ visit_zone: "Europe/Berlin", visit_utc: stored("datetime", "2026-12-24T08:00:00Z") },
        customer_id: null,
      },
    ],
    [2, { status: "st_later", shift_start: stored("datetime", start) }],
  ]);
  const { records } = await find([member("agent")], { select: [...fields, "createdAt", "createdBy"] });
  const [one, two] = records;
  assert.deepEqual(one, {
    ...{ id: idOf(1), version: 1, title: "é ", urgent: false, fee: { amount: "7.5000", currency: "EUR" } },
    ...{ shift: { start, end }, visit: { local: "2026-12-24T09:00:00", zone: "Europe/Berlin" } },
    ...{ status: "opened", customer: { unavailable: true } },
    ...{ createdAt: "2026-12-23T10:00:00.000Z", createdBy: null },
  });
  assert.deepEqual(two, {
    ...{ id: idOf(2), version: 1, title: null, urgent: null, fee: null, shift: { start, end: null }, visit: null },
    ...{ status: "st_later", customer: { unavailable: true } },
    ...{ createdAt: "2026-12-23T10:00:00.000Z", createdBy: null },
  });
});
