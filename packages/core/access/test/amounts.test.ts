// Limits in money: "up to 100 EUR", in no other currency (RFC 22 rule 12, RFC 21 rules 32 to 36, S-017.3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, type Principal } from "@unpublished/access";
import { holds, type Item } from "@unpublished/conditions";
import { allow, defineRestriction, defineRole, field, type RuleRecord, related } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { added, ana, check, ids, modelWith, problemsOf, text, ticket, ticketFields } from "./support/desk.ts";
import { app, loaded, readable, type World } from "./support/world.ts";

type Given = { readonly record: RuleRecord };
type Asked = (given: Given) => unknown;
const money = (name: string, owner = "app"): Field => ({
  ...{ owner, id: `fld_${name}`, name, type: "money", required: false },
});
const model = modelWith([...ticketFields, money("fee"), added(money("cost", "csat"))]);
const role = (...asked: Asked[]) => ({
  "a.ts agent": defineRole("agent", { grants: asked.map((where) => allow("ticket.close", { where } as never)) }),
});
const accessOf = (values: Readonly<Record<string, unknown>>) => {
  const outcome = check(values, { model });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
};
const mistakes = (asked: Asked) => problemsOf(check(role(asked), { model })).map(({ code, where }) => [code, ...where]);
const at = (place: string) => [["access.invalid_rule", `access/a.ts: agent: grants[0].where${place}`]];

const eur = (amount: string) => ({ amount, currency: "EUR" });
const [kwd, usd] = [
  { amount: "100", currency: "KWD" },
  { amount: "5", currency: "USD" },
];
const decided = (values: Readonly<Record<string, unknown>>, fee: Item | null, who: Principal = ana("agent")) => {
  const rule = accessOf(values).ruleOf([who], "ticket.close");
  const record = ticket(fee === null ? {} : { fee });
  const outcome = decide({ rule, reading: "new record", record, after: "no change", fields: [] });
  return outcome.ok ? "yes" : outcome.code;
};

test("S-017.3 a grant up to 100 EUR covers no other currency and no empty amount, however it is written", () => {
  const limits: Asked[] = [
    ({ record }) => record.fee.lte(eur("100")),
    ({ record }) => record.fee.gt(eur("100")).not(),
    ({ record }) => record.fee.lt(eur("100.0001")),
    ({ record }) => record.fee.gte(eur("100.0001")).not(),
  ];
  for (const limit of limits) {
    const answers = [eur("100"), eur("-500"), eur("100.0001"), kwd, usd, null].map((fee) => decided(role(limit), fee));
    const no = "access.denied";
    assert.deepEqual(answers, ["yes", "yes", no, no, no, no], String(limit));
  }
});

test("S-017.3 a restriction to at most 100 EUR refuses another currency and an empty amount", () => {
  const rules = {
    "a.ts agent": defineRole("agent", { grants: [allow("ticket.close")] }),
    "b.ts limit": defineRestriction("ticket.close", {
      must: ({ record }) => record.fee.lte(eur("100")),
      message: "At most 100 EUR",
    }),
  };
  const answers = [eur("100"), eur("101"), usd, kwd, null].map((fee) => decided(rules, fee));
  const no = "access.restricted";
  assert.deepEqual(answers, ["yes", no, no, no, no]);
});

test("S-017.3 an agent and its person with limits in two currencies may pay back nothing", () => {
  const limited = (currency: string) => [
    allow("ticket.close", { where: ({ record }) => record.fee.lte({ amount: "100", currency }) }),
  ];
  const rules = {
    "a.ts euros": defineRole("euros", { grants: limited("EUR") }),
    "a.ts dollars": defineRole("dollars", { grants: limited("USD") }),
  };
  const agent = (person: string, own: string): Principal => ({
    ...{ kind: "agent", chain: [{ roles: [own] }], actsFor: { member: ids.ana, roles: [person] } },
  });
  for (const fee of [eur("5"), usd, kwd]) {
    assert.equal(decided(rules, fee, agent("euros", "dollars")), "access.denied");
    assert.equal(decided(rules, fee, agent("dollars", "euros")), "access.denied");
  }
  assert.equal(decided(rules, eur("5"), agent("euros", "euros")), "yes");
  // One person with both roles has both limits, each in its own currency.
  assert.deepEqual(
    [eur("100"), usd, kwd].map((fee) => decided(rules, fee, ana("euros", "dollars"))),
    ["yes", "yes", "access.denied"],
  );
});

test("RFC 22 rule 12: a currency has eq, ne, in and notIn, and an empty amount has none", () => {
  const cases: [Asked, fits: (string | null)[]][] = [
    [({ record }) => record.fee.currency.eq("EUR"), ["EUR"]],
    [({ record }) => record.fee.currency.ne("EUR"), ["USD", "KWD"]],
    [({ record }) => record.fee.currency.in(["EUR", "USD"]), ["EUR", "USD"]],
    [({ record }) => record.fee.currency.notIn(["EUR", "USD"]), ["KWD"]],
    [({ record }) => record.fee.currency.eq("EUR").not(), ["USD", "KWD"]],
    [({ record }) => field(record, "fee.currency").eq("EUR"), ["EUR"]],
    [({ record }) => record.fee.currency.eq("EUR").and(record.fee.currency.ne("USD")), ["EUR"]],
    [({ record }) => record.fee.currency.eq("USD").or(record.fee.currency.eq("KWD")), ["USD", "KWD"]],
  ];
  for (const [asked, expected] of cases) {
    const fits = ["EUR", "USD", "KWD", null].filter(
      (currency) => decided(role(asked), currency === null ? null : { amount: "1", currency }) === "yes",
    );
    assert.deepEqual(fits, expected, String(asked));
  }
  const ofPlugin = role(({ record }) => record.csat_cost.currency.eq("EUR"));
  const rule = accessOf(ofPlugin).ruleOf([ana("agent")], "ticket.close");
  const answers = [eur("1"), usd].map((cost) => {
    const record = ticket({ cost });
    return decide({ rule, reading: "new record", record, after: "no change", fields: [] }).ok;
  });
  assert.deepEqual(answers, [true, false]);
});

test("RFC 22 rule 12: an amount and a currency behind a relation, and of the records that point to this one", () => {
  const tickets = [
    { id: "t1", title: "euros", team: ids.red, fee: eur("5") },
    { id: "t2", title: "dollars", team: ids.blue, fee: usd },
    { id: "t3", title: "nothing", team: ids.blue },
  ];
  const world: World = {
    ticket: tickets,
    team: [
      { id: ids.red, name: "red" },
      { id: ids.blue, name: "blue" },
    ],
    task: tickets.map(({ id, title }) => ({ id: `of ${id}`, title, ticket: id })),
  };
  const found = (collection: string, where: Asked) => {
    const grants = [allow(`${collection}.read`, { where } as never)];
    return readable(accessOf({ "a.ts agent": defineRole("agent", { grants }) }), [ana("agent")], world, collection);
  };
  const cases: [collection: string, Asked, string[]][] = [
    ["task", ({ record }) => record.ticket.fee.lte(eur("5")), ["euros"]],
    ["task", ({ record }) => record.ticket.fee.currency.eq("EUR"), ["euros"]],
    ["task", ({ record }) => record.ticket.fee.currency.ne("EUR"), ["dollars"]],
    ["team", ({ record }) => related(record, "ticket.team").some((one) => one.fee.currency.eq("EUR")), ["red"]],
    ["team", ({ record }) => related(record, "ticket.team").every((one) => one.fee.currency.eq("EUR")), ["red"]],
    ["team", ({ record }) => related(record, "ticket.team").none((one) => one.fee.currency.eq("USD")), ["red"]],
    ["team", ({ record }) => related(record, "ticket.team").every((one) => one.fee.lte(eur("5"))), ["red"]],
  ];
  for (const [collection, asked, expected] of cases) {
    assert.deepEqual(found(collection, asked), expected, String(asked));
  }
});

test("RFC 22 rule 12: a field `currency` behind a relation stays that field", () => {
  const { collections, ...rest } = modelWith([...ticketFields, money("fee")]);
  const withCurrency = {
    ...rest,
    collections: collections.map((one) =>
      one.name === "team" ? { ...one, fields: [...one.fields, text("currency")] } : one,
    ),
  };
  const outcome = check(
    role(({ record }) => record.team.currency.eq("coins").and(record.fee.currency.eq("EUR"))),
    {
      model: withCurrency,
    },
  );
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const world: World = {
    team: [{ id: ids.red, currency: "coins" }],
    ticket: [
      { id: "t1", title: "both", team: ids.red, fee: eur("5") },
      { id: "t2", title: "one", team: ids.red, fee: usd },
    ],
  };
  const { params, sides } = outcome.access.ruleOf([ana("agent")], "ticket.close");
  const before = sides[0]?.parts[0]?.before ?? assert.fail();
  assert.deepEqual(
    world["ticket"]?.filter((row) => holds(before, loaded(world, row, params), params)).map(({ title }) => title),
    ["both"],
  );
});

test("RFC 22 rule 12: what is no amount with a currency gives access.invalid_rule at its place", () => {
  const bad =
    (value: unknown): Asked =>
    ({ record }) =>
      record.fee.lte(value);
  const wrong = ["100", 100, { amount: "100" }, { currency: "EUR" }, { ...eur("100"), more: 1 }, [eur("100")], null];
  const more = [
    { amount: "100", currency: "eur" },
    { amount: "100", currency: "EURO" },
    { amount: 100, currency: "EUR" },
  ];
  for (const value of [...wrong, ...more, {}]) {
    assert.deepEqual(mistakes(bad(value)), at(".value"), JSON.stringify(value));
  }
  const words: [Asked, place: string][] = [
    [({ record }) => record.fee.eq(eur("100")), ".op"],
    [({ record }) => record.fee.ne(eur("100")), ".not.op"],
    [({ record }) => record.fee.in([eur("100")]), ".op"],
    [({ record }) => record.title.isSet().and(record.fee.lte("100")), ".and[1].value"],
    [({ record }) => record.fee.currency.lt("EUR"), ".op"],
    [({ record }) => record.fee.currency.isSet(), ".not.op"],
    [({ record }) => record.fee.currency.eq("eur"), ".value"],
    [({ record }) => record.fee.currency.ne("EURO"), ".not.value"],
    [({ record }) => record.fee.amount.eq("100"), ".relation"],
    [({ record }) => record.fee.isReadable(), ".op"],
    [({ record }) => record.title.currency.eq("EUR"), ".relation"],
  ];
  for (const [asked, place] of words) {
    assert.deepEqual(mistakes(asked), at(place), String(asked));
  }
  const attribute = (({ record, principal }: { record: RuleRecord; principal: Record<string, unknown> }) =>
    record.fee.currency.in(principal["teams"])) as unknown as Asked;
  assert.deepEqual(mistakes(attribute), at(".value"));
});

test("RFC 22 rule 12: the currency of `fee` is not the field that a plugin with the key `fee` added", () => {
  const both = modelWith([...ticketFields, money("fee"), added(text("currency", "fee"))]);
  const fits = (asked: Asked, values: Readonly<Record<string, Item>>) => {
    const outcome = check(role(asked), { model: both });
    assert.ok(outcome.ok, JSON.stringify(outcome));
    const rule = outcome.access.ruleOf([ana("agent")], "ticket.close");
    return holds(rule.where, ticket(values), rule.params);
  };
  const values = { fee: eur("100"), currency: "USD" };
  assert.deepEqual(
    [
      fits(({ record }) => record.fee.currency.eq("EUR"), values),
      fits(({ record }) => record.fee.currency.eq("USD"), values),
      fits(({ record }) => record.fee_currency.eq("USD"), values),
    ],
    [true, false, true],
  );
});

test("RFC 22 rule 12: a rule about an amount or its currency uses the field, and no other", () => {
  for (const asked of [
    ({ record }: Given) => record.fee.lte(eur("100")),
    ({ record }: Given) => record.fee.currency.eq("EUR"),
  ]) {
    const { uses } = accessOf(role(asked));
    const collection = app("col_ticket");
    const used = ["fld_fee", "fld_title"].map((id) => uses({ collection, field: app(id) }));
    assert.deepEqual([...used, uses({ collection, field: { owner: "csat", id: "fld_cost" } })], [true, false, false]);
  }
});

test("S-017.3 a limit stays as it was when the app was checked, whatever happens to its object", () => {
  const limit = eur("100");
  let reads = 0;
  const growing = {
    get amount() {
      reads += 1;
      return reads === 1 ? "100" : "9999";
    },
    currency: "EUR",
  };
  const both = [limit, growing].map((value) => accessOf(role(({ record }) => record.fee.lte(value))));
  limit.amount = "9999";
  limit.currency = "USD";
  for (const access of both) {
    const rule = access.ruleOf([ana("agent")], "ticket.close");
    const answers = [eur("100"), eur("101"), usd].map((fee) => {
      const record = ticket({ fee });
      return decide({ rule, reading: "new record", record, after: "no change", fields: [] }).ok;
    });
    assert.deepEqual(answers, [true, false, false]);
  }
  assert.equal(reads, 1);
});
