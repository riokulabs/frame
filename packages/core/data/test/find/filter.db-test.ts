// A filter, which goes only by what each who asks may read everywhere (RFC 27 rules 12, 13 and 44).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, agent, birch, desk, idOf, member, numbersOf, reads, readsOf } from "./support/desk.ts";

const is = (field: string, value: string) => ({ field, op: "eq", value });
const customer = (some: object) => ({ relation: "customer", some });
const nothing = { records: [], more: false };
/** A database that nobody may reach. */
const unreachable = { read: () => assert.fail("Something reached the server.") } as unknown as Database;

test(`${engine}: RFC 27 rule 12: one ticket by its ID, and one answer for all that are not there`, async (t) => {
  const { find, saveIn } = await desk(t, { agent: [reads(["title"], "red")] });
  await saveIn(acme, [
    [1, { title: "Printer", team: "red" }],
    [2, { title: "Hidden", team: "blue" }],
  ]);
  await saveIn(birch, [[3, { title: "Elsewhere", team: "red" }]]);
  const byId = (number: number) => find([member("agent")], { where: is("id", idOf(number)), select: ["title"] });
  assert.deepEqual(await byId(1), { records: [{ id: idOf(1), version: 1, title: "Printer" }], more: false });
  // Hidden, of another workspace, and one that nobody has.
  for (const number of [2, 3, 4]) {
    assert.deepEqual(await byId(number), nothing);
  }
});

test(`${engine}: RFC 27 rule 12: a filter that is always true opens no other record`, async (t) => {
  const { find, saveIn } = await desk(t, { agent: [reads(["title"], "red"), reads(["title"], "green")] });
  const teams = ["red", "blue", "green"];
  await saveIn(
    acme,
    teams.map((team, index) => [index + 1, { title: "a", team }] as const),
  );
  await saveIn(birch, [[4, { title: "a", team: "red" }]]);
  const isEmpty = { field: "title", op: "isEmpty" };
  for (const where of [
    { or: [isEmpty, { not: isEmpty }] },
    { not: { and: [isEmpty, is("title", "b")] } },
    { or: [is("title", "a"), is("title", "b")] },
  ]) {
    assert.deepEqual(numbersOf((await find([member("agent")], { where })).records), [1, 3], JSON.stringify(where));
  }
  // The filter goes before the page is cut.
  await saveIn(acme, [[5, { title: "b", team: "red" }]]);
  const { records, more } = await find([member("agent")], { where: is("title", "b"), limit: 1 });
  assert.deepEqual([numbersOf(records), more], [[5], false]);
});

test(`${engine}: S-025.2: a filter by a field that is hidden on some records, or on all, is refused`, async (t) => {
  const { find } = await desk(t, {
    // `secret` on some tickets only, and `fee` on none.
    tom: [reads(["title", "customer"]), reads(["secret"], "red"), readsOf("customer", ["name"])],
    person: [reads(["title", "secret"])],
    helper: [reads(["title"])],
    "no-link": [reads(["title"]), readsOf("customer", ["name"])],
    "no-name": [reads(["title", "customer"]), readsOf("customer", [])],
  });
  const secret = is("secret", "a");
  const red = customer(is("name", "Red"));
  const cases = [
    [[member("tom")], secret, "secret"],
    [[member("tom")], { not: secret }, "secret"],
    [[member("tom")], { or: [is("title", "a"), secret] }, "secret"],
    [[member("tom")], { field: "secret", op: "isEmpty" }, "secret"],
    [[member("tom")], { field: "fee", op: "isEmpty" }, "fee"],
    [[agent(["helper"], ["person"])], secret, "secret"],
    [[member("no-link")], red, "customer.name"],
    [[member("no-name")], red, "customer.name"],
    [[member("person")], red, "customer.name"],
  ] as const;
  for (const [bearers, where, name] of cases) {
    // No record would fit, and nothing is asked for.
    await assert.rejects(
      find(bearers, { where }, { at: unreachable }),
      { code: "access.field_not_readable", fields: [name] },
      JSON.stringify(where),
    );
  }
  assert.deepEqual(await find([member("person")], { where: secret }), nothing);
  assert.deepEqual(await find([member("tom")], { where: red }), nothing);
});

test(`${engine}: RFC 21 rules 16 and 17: neither a condition nor its opposite tells of a customer that is hidden or gone`, async (t) => {
  const { find, saveIn } = await desk(
    t,
    {
      all: [reads(["customer"]), readsOf("customer", ["name"])],
      some: [reads(["customer"]), readsOf("customer", ["name"], (record) => record.name?.eq("Blue"))],
    },
    { foreignKeys: false },
  );
  const names = ["Red", "Blue", "Green"];
  await saveIn(
    acme,
    names.map((name, index) => [index + 11, { name }] as const),
    "customer",
  );
  // The same ID as the red one, in another workspace.
  await saveIn(birch, [[11, { name: "Blue" }]], "customer");
  const targets = [11, 12, 13];
  await saveIn(acme, [
    ...targets.map((target, index) => [index + 1, { customer_id: idOf(target) }] as const),
    [4, { customer_id: null }],
    // This customer is gone.
    [5, { customer_id: idOf(19) }],
  ]);
  const red = customer(is("name", "Red"));
  const none = { field: "customer", op: "isEmpty" };
  const byId = is("customer", idOf(11));
  const answers = (bearers: Parameters<typeof find>[0]) =>
    Promise.all(
      [red, { not: red }, byId, { not: byId }, none, { not: none }].map(async (where) =>
        numbersOf((await find(bearers, { where })).records),
      ),
    );
  assert.deepEqual(await answers([member("all")]), [[1], [2, 3, 4], [1], [2, 3, 4], [4], [1, 2, 3]]);
  // Tickets 1 and 3 have a hidden one, red and green: no answer has either of them, just as none ever has ticket 5.
  const hidden = [[], [2, 4], [], [2, 4], [4], [2]];
  assert.deepEqual(await answers([member("some")]), hidden);
  assert.deepEqual(await answers([agent(["all"], ["some"])]), hidden);
  assert.deepEqual(await answers([agent(["some"], ["all"])]), hidden);
});

test(`${engine}: RFC 22 rule 39: 60,000 values reach the server, and one more does not`, async (t) => {
  const many = (count: number) => Array.from({ length: count }, (_, index) => `value ${index}`);
  const { find, saveIn } = await desk(t, {
    agent: [
      readsOf("ticket", ["title", "customer"], (record) => record.title?.in(many(500))),
      readsOf("customer", ["name"], (record) => record.name?.in(many(500))),
    ],
  });
  await saveIn(acme, [[1, { title: "value 7" }]]);
  const both = [member("agent"), member("agent")];
  // Two people with 500 values each in their rule for customers, and the ID: 50 times 1,001. Their rules for tickets
  // have 1,000, the workspace is one, and the page has two. That is 51,053, so 8,947 are left.
  const byCustomer = Array.from({ length: 50 }, () => is("customer", idOf(1)));
  const lists = (last: number) =>
    [...Array.from({ length: 8 }, () => 1000), last].map((count) => ({ field: "title", op: "in", value: many(count) }));
  const { records } = await find(both, { where: { or: [...byCustomer, ...lists(947)] }, select: ["title"] });
  assert.deepEqual(numbersOf(records), [1]);
  await assert.rejects(find(both, { where: { or: [...byCustomer, ...lists(948)] }, select: ["title"] }), {
    code: "data.query_too_large",
    message:
      "This question has 59 comparisons and 8948 values in lists. Together with the access rules, that is too large.",
  });
});
