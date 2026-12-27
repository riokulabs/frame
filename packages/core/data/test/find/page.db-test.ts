// A list by ID, as each who asks may see it (RFC 27 rules 1, 5, 11, 12, 14, 19 and 43).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FoundRecord } from "@unpublished/contracts";
import { type Database, DatabaseError, stored } from "@unpublished/database";
import { engine, onceOf } from "../support/database.ts";
import { acme, agent, app, birch, desk, idOf, member, model, numbersOf, reads, sendingBy } from "./support/desk.ts";

const once = onceOf(test);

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

once(`${engine}: RFC 27 rules 12 and 19: hidden records are left out before the page is cut`, async (t) => {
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

once(`${engine}: RFC 27 rule 11: who may read nothing hears one answer, and nothing reaches the server`, async (t) => {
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

once(`${engine}: RFC 27 rules 11, 12 and 14: an agent and its person each have to be allowed`, async (t) => {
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

once(`${engine}: RFC 27 rule 12: of two records with the same ID, only that of the own workspace comes`, async (t) => {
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

once(`${engine}: S-052.2: a database that fails gives an error, and never an empty list`, async (t) => {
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

test(`${engine}: (S) S-021 appointments in several zones are listed by their moment, so nobody misses one`, async (t) => {
  const { find, saveIn } = await desk(t, { agent: [reads(["title", "visit"])] });
  const visit = (time: string, zone: string, utc: string) => ({
    ...{ visit_local: `2099-03-01 ${time}`, visit_zone: zone, visit_utc: stored("datetime", utc) },
  });
  await saveIn(acme, [
    [1, visit("08:00:00", "America/New_York", "2099-03-01T13:00:00Z")],
    [2, visit("08:00:00", "Europe/Berlin", "2099-03-01T07:00:00Z")],
    [3, visit("09:00:00", "Asia/Tokyo", "2099-03-01T00:00:00Z")],
    [4, {}],
  ]);
  const listed = async (op: string, value: unknown, more: object = {}) =>
    numbersOf(
      (await find([member("agent")], { where: { field: "visit", op, value, ...more }, sort: ["visit"] })).records,
    );
  // By the clock on the wall, all three would be at eight or later, and Tokyo the last.
  assert.deepEqual(await listed("gte", "2099-03-01T07:00:00Z"), [2, 1]);
  assert.deepEqual(await listed("gt", "2099-03-01T07:00:00Z"), [1]);
  assert.deepEqual(await listed("gte", { local: "2099-03-01T08:00:00", zone: "Europe/Berlin" }), [2, 1]);
  assert.deepEqual(await listed("lte", { local: "2099-03-01T07:00:00", zone: "Europe/London" }), [3, 2]);
  assert.deepEqual(await listed("gte", { now: true }), [3, 2, 1]);
  await assert.rejects(listed("eq", "2099-03-01T07:00:00Z"), { code: "input.invalid" });
});

test(`${engine}: S-021 a list of what is still to come reads its index, and not every appointment of the past`, async (t) => {
  const [ticket, ...others] = model.collections;
  assert.ok(ticket);
  const indexed = { ...ticket, indexes: [[{ field: app("fld_visit") }]] };
  const own = { ...model, collections: [indexed, ...others] };
  const open = await desk(t, { agent: [reads(["visit"])] }, { model: own });
  const at = (number: number) => new Date(Date.UTC(2099, 0, 1) + number * 3_600_000).toISOString();
  const rows = range(1, 1500).map((number) => {
    const utc = stored("datetime", at(number));
    return [number, { visit_local: at(number).slice(0, 19), visit_zone: "UTC", visit_utc: utc }] as const;
  });
  await open.saveIn(acme, rows);
  await open.renewStatistics("ticket");
  const plans: Promise<string>[] = [];
  const where = { field: "visit", op: "gte", value: at(1480) };
  const { records } = await open.database.read(acme, (session) => {
    const watched = sendingBy(session, (query, forms) => {
      plans.push(open.planOf(acme, query));
      return session.rows(query, forms);
    });
    return open.find([member("agent")], { where, sort: ["visit"] }, { at: watched });
  });
  assert.equal(records.length, 21);
  const index = open.tables.find(({ name }) => name === "ticket")?.keys.find((key) => key.columns[1] === "visit_utc");
  assert.deepEqual(index?.columns, ["workspace_id", "visit_utc", "id"]);
  // Those without a value are asked for first, by themselves.
  const plan = (await Promise.all(plans)).at(-1) ?? "";
  assert.ok(plan.includes(index.name), plan);
});
