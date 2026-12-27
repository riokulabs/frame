// Restrictions: what everybody has to meet (RFC 22 rules 4, 7, 28, 29, 32 and 36, S-025.4).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, type Principal } from "@unpublished/access";
import { checkedParams, type Item } from "@unpublished/conditions";
import { allow, defineAttribute, defineRestriction, defineRole, except, related } from "@unpublished/contracts";
import { ana, ben, ids, problemsOf, ticket } from "./support/desk.ts";
import { accessIn, app, checkIn, type Given, readable, teams, type World } from "./support/world.ts";

const role = (...rights: string[]) => defineRole("agent", { grants: rights.map((right) => allow(right)) });
const restrict = (right: string, must: unknown, message = "no") => defineRestriction(right, { must, message } as never);
const titled =
  (value: string) =>
  ({ record }: Given) =>
    record.title.eq(value);
const leadsOnly = restrict(
  "ticket.read",
  ({ record, principal }: Given) => record.confidential.eq(false).or(record.lead.eq(principal.member)),
  "Only the lead of a confidential ticket can see it",
);
const mine = defineAttribute("teams", {
  from: "team",
  where: (({ record, principal }: Given) =>
    related(record, "seat.team").some((seat) => seat.member.eq(principal.member))) as never,
});
const system: Principal = { kind: "system", roles: ["agent"] };
const service: Principal = { kind: "service", roles: ["agent"] };

test("RFC 22 rules 29 and 33: the rule of the example for reading tickets, whole", () => {
  const where = ({ record, principal }: Given) => record.team.in(principal.teams);
  const grants = [allow("ticket.read", { where, fields: except("billingNotes") } as never)];
  const values = { "a.ts teams": mine, "a.ts agent": defineRole("agent", { grants }), "a.ts leadsOnly": leadsOnly };
  const every = { and: [] };
  const isMember = (id: string) => ({ field: app(id), op: "eq", value: { param: "member" }, form: "id" });
  const inMyTeams = {
    ...{ relation: { to: app("fld_team") }, collection: app("col_team") },
    some: {
      and: [
        every,
        {
          relation: { from: { collection: app("col_seat"), field: app("fld_team") } },
          collection: app("col_seat"),
          some: { and: [every, isMember("fld_member")] },
        },
      ],
    },
  };
  const open = { field: app("fld_confidential"), op: "eq", value: false, form: "boolean" };
  const must = { or: [open, isMember("fld_lead")] };
  const fields = new Set(
    ["title", "confidential", "team", "lead", "customer", "gone"].map((name) => `app.fld_${name}`),
  );
  assert.deepEqual(accessIn(values, () => ({ and: [] })).ruleOf([ana("agent")], "ticket.read"), {
    never: false,
    sides: [{ parts: [{ before: inMyTeams, fields }] }],
    must: [{ must, message: "Only the lead of a confidential ticket can see it" }],
    where: { and: [{ or: [inMyTeams] }, must] },
    params: { [checkedParams]: { member: ids.ana } },
    namesMember: true,
  });
});

test("RFC 22 rules 4, 7 and 23: every mistake in a restriction, each with its place", () => {
  const good = titled("a");
  const raw = (right: string, written: unknown) => defineRestriction(right, written as never);
  const cases: [value: unknown, problems: [place: string, message: string][]][] = [
    [restrict("order.read", good), [["right", 'No collection and no action gives the right "order.read".']]],
    [
      restrict("report.send", good),
      [["right", "report.send is about no record, so a restriction has nothing to look at."]],
    ],
    [restrict("ticket.read", good, ""), [["message", "This is no text of 1 to 200 characters."]]],
    [restrict("ticket.read", good, "a".repeat(201)), [["message", "This is no text of 1 to 200 characters."]]],
    [raw("ticket.read", { message: "a" }), [["must", "The condition is missing."]]],
    [raw("ticket.read", { must: undefined, message: "a" }), [["must", '"must" is there, but undefined.']]],
    [raw("ticket.read", { must: good, message: "a", where: good }), [["where", '"where" means nothing here.']]],
    [raw("ticket.read", undefined), [["", "This restriction is no plain object."]]],
    [restrict("ticket.read", () => false), [["must", conditionExpected]]],
    [
      restrict("ticket.read", ({ record }: Given) => record.team.notIn()),
      [["must.not.value", "Expected: a list of values."]],
    ],
    [restrict("ticket.read", ({ record }: Given) => record.team.in()), [["must.value", "Expected: a list of values."]]],
    [
      raw("order.read", { must: "a text", message: 1 }),
      [
        ["right", 'No collection and no action gives the right "order.read".'],
        ["message", "This is no text of 1 to 200 characters."],
        ["must", "This is no function."],
      ],
    ],
    [restrict("ticket.read", good, "a"), []],
    [restrict("ticket.create", good, "\u{1f600}".repeat(200)), []],
  ];
  for (const [value, problems] of cases) {
    assert.deepEqual(
      problemsOf(checkIn({ "a.ts one": value })).map(({ code, where, message }) => [code, where, message]),
      problems.map(([place, message]) => [
        "access.invalid_rule",
        [`access/a.ts: one${place === "" ? "" : `: ${place}`}`],
        message,
      ]),
    );
  }
});
const conditionExpected = "A condition is expected here or in a part of it, and something else was given.";

test("RFC 22 rules 7 and 36: a restriction is met before and after, and the one that fails gives its message", () => {
  const rights = ["read", "create", "update", "delete", "close", "reply"].map((verb) => `ticket.${verb}`);
  const values = Object.fromEntries(
    rights.flatMap((right, at) => [
      [`b.ts first${at}`, restrict(right, titled("ok"), "title")],
      [`b.ts second${at}`, restrict(right, ({ record }: Given) => record.billingNotes.isEmpty(), "notes")],
    ]),
  );
  const { ruleOf } = accessIn({ ...values, "a.ts agent": role(...rights) });
  const good = { title: "ok" };
  const cases: [
    before: Readonly<Record<string, Item>>,
    after: Readonly<Record<string, Item>> | undefined,
    message: string,
  ][] = [
    [good, undefined, ""],
    [{}, undefined, "title"],
    [{ title: "ok", billingNotes: "a" }, undefined, "notes"],
    [good, good, ""],
    [good, {}, "title"],
    [{}, good, "title"],
    [{}, {}, "title"],
    [good, { title: "ok", billingNotes: "a" }, "notes"],
  ];
  for (const right of rights) {
    const isChange = !["read", "create", "delete"].includes(right.slice("ticket.".length));
    for (const [before, after, message] of cases.filter(([, one]) => isChange || one === undefined)) {
      const outcome = decide({
        ...{ rule: ruleOf([ana("agent")], right), reading: "new record", record: ticket(before), fields: [] },
        after: after === undefined ? "no change" : ticket(after),
      });
      assert.deepEqual(outcome, message === "" ? { ok: true } : { ok: false, code: "access.restricted", message });
    }
  }
});

const tickets: World = {
  ticket: [
    { id: ids.red, title: "secret of Ana", confidential: true, lead: ids.ana },
    { id: ids.blue, title: "unknown", lead: ids.ben },
    { id: ids.ana, title: "open", confidential: false, lead: ids.ana },
  ],
};

test("RFC 22 rules 28 and 32: a restriction holds for everybody, for each by itself", () => {
  const access = accessIn({ "a.ts agent": role("ticket.read"), "a.ts leadsOnly": leadsOnly });
  assert.deepEqual(readable(access, [ana("agent")], tickets), ["secret of Ana", "open"]);
  assert.deepEqual(readable(access, [ben("agent")], tickets), ["unknown", "open"]);
  for (const other of [system, service, ben("agent")]) {
    assert.deepEqual(readable(access, [ana("agent"), other], tickets), ["open"]);
    assert.deepEqual(readable(access, [other, ana("agent")], tickets), ["open"]);
  }
  assert.deepEqual(readable(access, [system], tickets), ["open"]);
  // Unknown stays unknown under `not`.
  const must = ({ record, principal }: Given) =>
    record.confidential.eq(false).or(record.lead.eq(principal.member).not());
  const others = accessIn({ "a.ts agent": role("ticket.read"), "a.ts others": restrict("ticket.read", must) });
  assert.deepEqual(readable(others, [system], tickets), ["open"]);
  assert.deepEqual(readable(others, [ana("agent")], tickets), ["unknown", "open"]);
});

test("RFC 22 rule 36: a declared action passes no restriction by, also if nobody asks", () => {
  const access = accessIn({
    "a.ts agent": role("ticket.close"),
    "a.ts closed": restrict("ticket.close", titled("ok")),
  });
  const ask = (...principals: Principal[]) =>
    decide({
      ...{ rule: access.ruleOf(principals, "ticket.close"), reading: "new record", record: ticket({ title: "no" }) },
      ...{ after: "no change", fields: [], declared: true },
    });
  const restricted = { ok: false, code: "access.restricted", message: "no" };
  assert.deepEqual(ask(ana("agent")), restricted);
  assert.deepEqual(ask(ana()), restricted);
  assert.deepEqual(ask(), { ok: false, code: "access.denied" });
});

test("S-025.4 a gap in the data opens nothing", () => {
  const withRule = (where: unknown) => ({
    "a.ts agent": defineRole("agent", { grants: [allow("ticket.read", { where } as never)] }),
  });
  const read = (values: Readonly<Record<string, unknown>>, world: World = teams) =>
    readable(accessIn(values), [ana("agent")], world);
  const notBlue = ({ record }: Given) => record.team.ne(ids.blue);
  const others = ["of Red", "of Green", "of Left", "of Closed"];
  assert.deepEqual(read(withRule(notBlue)), others);
  assert.deepEqual(read({ "a.ts agent": role("ticket.read"), "a.ts not": restrict("ticket.read", notBlue) }), others);
  assert.deepEqual(read(withRule(({ record }: Given) => record.team.isEmpty())), ["of nobody"]);
  const approved: World = {
    ticket: [
      { id: ids.red, title: "all active" },
      { id: ids.blue, title: "one is not" },
      { id: ids.ana, title: "none" },
      { id: ids.ben, title: "one is unknown" },
    ],
    approver: [
      { id: "1", ticket: ids.red, active: true },
      { id: "2", ticket: ids.red, active: false, gone: "yes" },
      { id: "3", ticket: ids.blue, active: true },
      { id: "4", ticket: ids.blue, active: false },
      { id: "5", ticket: ids.ben },
    ],
  };
  const allActive = ({ record }: Given) => related(record, "approver.ticket").every((one) => one.active.eq(true));
  assert.deepEqual(read(withRule(allActive), approved), ["all active"]);
});

test("RFC 22 rule 28: two members in one list do not share their teams", () => {
  const where = ({ record, principal }: Given) => record.team.in(principal.teams);
  const agent = defineRole("agent", { grants: [allow("ticket.read", { where } as never)] });
  const access = accessIn({ "a.ts teams": mine, "a.ts agent": agent });
  assert.deepEqual(readable(access, [ana("agent")], teams), ["of Red"]);
  assert.deepEqual(readable(access, [ben("agent")], teams), ["of Blue"]);
  assert.deepEqual(readable(access, [ana("agent"), ben("agent")], teams), []);
  const restricted = accessIn({
    ...{ "a.ts teams": mine, "a.ts agent": role("ticket.read") },
    "a.ts own": restrict("ticket.read", where),
  });
  assert.deepEqual(readable(restricted, [ana("agent")], teams), ["of Red"]);
  assert.deepEqual(readable(restricted, [ben("agent"), ana("agent")], teams), []);
});
