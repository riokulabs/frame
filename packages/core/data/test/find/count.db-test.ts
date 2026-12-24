// How many records a list has: those that whoever asks may read, on every page the same (RFC 27 rules 13, 26 and 27).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, birch, idOf, member, numbersOf, readsOf } from "./support/desk.ts";
import { asker, counted, deskFor, everything, fill, names, pagesOf, small } from "./support/paged.ts";

const ofRed = readsOf("ticket", names, (record) => record.team?.eq("red"));

test(`${engine}: RFC 27 rule 26: "capped" stops at 10,000, "exact" does not, and two hidden ones are in neither (S)`, async (t) => {
  const own = await deskFor(t, { agent: everything, red: [ofRed] });
  await own.database.transaction(acme, async (session) => {
    await fill(session, 10_001);
    const { build, run, workspaceId } = session;
    // All but two of them.
    await run(
      build
        .updateTable("ticket")
        .set({ team: "red" })
        .where("workspace_id", "=", workspaceId)
        .where("id", ">", idOf(2)),
    );
  });
  const countFor = async (role: string, question: object) =>
    (await own.find([member(role)], { limit: 1, ...question })).count;
  const upTo = (value: number) => ({ where: { field: "number", op: "lte", value } });
  assert.deepEqual(await countFor("agent", { count: "exact" }), { count: 10_001, more: false });
  assert.deepEqual(await countFor("agent", { count: "capped" }), { count: 10_000, more: true });
  assert.deepEqual(await countFor("agent", { count: "capped", ...upTo(10_000) }), { count: 10_000, more: false });
  assert.deepEqual(await countFor("red", { count: "exact" }), { count: 9999, more: false });
  assert.deepEqual(await countFor("red", { count: "capped" }), { count: 9999, more: false });
});

test(`${engine}: RFC 27 rule 27: 38 of 40 on each page, whatever the page has, and nothing of another workspace (S)`, async (t) => {
  const own = await deskFor(t, { agent: everything, red: [ofRed] });
  const tickets = small(
    ...Array.from({ length: 40 }, (_, index) => ({
      ...{ team: index === 4 || index === 20 ? "blue" : "red" },
      ...(index % 3 === 0 ? {} : { shelf: index }),
    })),
  );
  await own.saveIn(acme, tickets);
  await own.saveIn(birch, tickets);
  const red = [member("red")];
  for (const count of ["capped", "exact"]) {
    // Some have no shelf, so this list is read in two halves.
    const question = { sort: ["shelf"], limit: 15, count };
    const first = await own.find(red, question);
    const second = await own.find(red, { ...question, after: first.next });
    const third = await own.find(red, { ...question, after: second.next });
    assert.deepEqual(
      [first, second, third].map(({ records, more }) => [records.length, more]),
      [
        [15, true],
        [15, true],
        [8, false],
      ],
    );
    for (const page of [first, second, third, await own.find(red, { ...question, offset: 100 })]) {
      assert.deepEqual(page.count, { count: 38, more: false });
    }
  }
  const none = { where: { field: "number", op: "gt", value: 40 }, count: "exact" };
  assert.deepEqual(await own.find(red, none), { records: [], more: false, count: { count: 0, more: false } });
});

test(`${engine}: RFC 27 rule 27: a list has as many as its pages, also by what a hidden customer is called (S)`, async (t) => {
  const shown = readsOf("customer", ["number", "name"], (record) => record.name?.in(["Mia", "Ben"]));
  // Two grants that both fit some tickets: each ticket counts once.
  const some = [ofRed, readsOf("ticket", names, (record) => record.team?.in(["red", "blue"])), shown];
  const own = await deskFor(t, { agent: some, all: everything });
  const customers = ["Mia", "Ben", "Zoe"].map((name, index) => [101 + index, { number: index + 1, name }] as const);
  await own.saveIn(acme, customers, "customer");
  await own.saveIn(
    acme,
    small(
      ...Array.from({ length: 24 }, (_, index) => ({
        ...{ team: ["red", "blue", "green", null][index % 4], shelf: index % 5 },
        customer_id: index % 6 === 5 ? null : idOf(101 + (index % 3)),
      })),
    ),
  );
  const isHidden = { relation: "customer", some: { field: "number", op: "eq", value: 3 } };
  for (const [where, wanted] of [
    [undefined, 12],
    [{ field: "shelf", op: "lt", value: 2 }, 6],
    [{ field: "customer", op: "isEmpty" }, 2],
    [{ not: { field: "shelf", op: "eq", value: 0 } }, 9],
  ] as const) {
    const question = { ...(where && { where }), sort: ["-customer.number"], limit: 5 };
    const pages = await pagesOf(own, question).then((all) => all.flat());
    const { count } = await own.find(asker, { ...question, count: "exact" });
    assert.deepEqual([pages.length, count], [wanted, { count: wanted, more: false }], JSON.stringify(where));
  }
  // Four tickets are of Zoe, two of them red or blue. Whoever may not read her cannot find that out.
  for (const [role, wanted] of [
    ["agent", 0],
    ["all", 4],
  ] as const) {
    assert.equal((await own.find([member(role)], { where: isHidden, count: "exact" })).count?.count, wanted, role);
  }
});

test(`${engine}: RFC 27 rule 26: without "count" no statement counts, and with it one does`, async (t) => {
  const own = await deskFor(t);
  await own.saveIn(acme, small({}, {}, {}));
  await counted(own.database, async (at, sent) => {
    const page = await own.find(asker, { limit: 2 }, { at });
    assert.deepEqual([numbersOf(page.records), "count" in page, sent.length], [[1, 2], false, 1]);
    for (const [count, isCut] of [
      ["exact", false],
      ["capped", true],
    ] as const) {
      sent.length = 0;
      assert.equal((await own.find(asker, { limit: 2, count }, { at })).count?.count, 3);
      const [, counting, ...others] = sent;
      assert.deepEqual([others.length, counting?.compile().parameters.includes(10_001)], [0, isCut]);
    }
  });
});

test(`${engine}: RFC 27 rule 13: nobody counts by a field that is hidden on some of the records (S)`, async (t) => {
  const visible = readsOf("ticket", ["number", "team"]);
  const inRed = readsOf("ticket", ["number", "team", "shelf"], (record) => record.team?.eq("red"));
  const own = await deskFor(t, { agent: [visible, inRed] });
  const at = { read: () => assert.fail("Something reached the server.") } as unknown as Database;
  const shelf = { field: "shelf", op: "eq", value: 3 };
  for (const more of [{ where: shelf }, { where: { not: shelf } }, { sort: ["shelf"] }]) {
    for (const count of ["capped", "exact"]) {
      const refused = own.find(asker, { ...more, count }, { at });
      await assert.rejects(refused, { code: "access.field_not_readable", fields: ["shelf"] });
    }
  }
});
