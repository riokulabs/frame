// What deleting and restoring ask of the rules of an app (RFC 22, "Types"; RFC 25 rules 13, 22 and 30).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, decide, type Principal } from "@unpublished/access";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { ana, ben, check, ids } from "./support/desk.ts";
import { accessIn, app, type Given, loaded, readable, type World } from "./support/world.ts";

type Asked = (given: Given) => unknown;
const role = (...grants: ReturnType<typeof allow>[]) => ({ "a.ts agent": defineRole("agent", { grants }) });
const grant = (right: string, where: Asked, more: object = {}) => allow(right, { where, ...more } as never);
const must = (right: string, asked: Asked) => ({
  "b.ts must": defineRestriction(right, { must: asked as never, message: "no" }),
});
const attribute = (name: string, from: string, where: Asked) => ({
  [`c.ts ${name}`]: defineAttribute(name, { from, where: where as never }),
});

/** Every field of the app that some test names, as "ticket.title". */
const fields = [
  ...["title", "billingNotes", "confidential", "team", "lead", "customer"].map((name) => `ticket.${name}`),
  ...["customer.title", "customer.lead", "message.title", "message.ticket", "message.lead", "team.name"],
  ...["seat.team", "seat.member", "approver.ticket", "approver.active"],
];
const used = (values: Readonly<Record<string, unknown>>) => {
  const access = accessIn(values);
  return fields.filter((one) => {
    const [collection, field] = one.split(".");
    return access.uses({ collection: app(`col_${collection}`), field: app(`fld_${field}`) });
  });
};

const cases: [what: string, values: Readonly<Record<string, unknown>>, used: string[]][] = [
  ["no condition", role(allow("ticket.read"), allow("ticket.update", { fields: ["title"] } as never)), []],
  ["a grant", role(grant("ticket.read", ({ record }) => record.title.eq("a"))), ["ticket.title"]],
  ["a restriction", must("ticket.read", ({ record }) => record.confidential.eq(false)), ["ticket.confidential"]],
  ["a rule for deleting", role(grant("ticket.delete", ({ record }) => record.lead.isSet())), ["ticket.lead"]],
  ["a restriction on deleting", must("ticket.delete", ({ record }) => record.team.isSet()), ["ticket.team"]],
  [
    "what a change may lead to",
    role(
      grant("ticket.update", ({ record }) => record.title.eq("a"), {
        check: ({ record }: Given) => record.billingNotes.eq("b"),
      }),
    ),
    ["ticket.title", "ticket.billingNotes"],
  ],
  [
    "each part of and, or and not",
    role(
      grant("ticket.read", ({ record }) =>
        record.title.eq("a").and(record.lead.isSet().or(record.confidential.eq(true).not())),
      ),
    ),
    ["ticket.title", "ticket.confidential", "ticket.lead"],
  ],
  [
    "the relation and the field of another record",
    role(grant("ticket.read", ({ record }) => record.customer.title.eq("a"))),
    ["ticket.customer", "customer.title"],
  ],
  [
    "a relation from the other side",
    role(
      grant("ticket.read", ({ record }) =>
        related(record, "approver.ticket").none((approver: Given["record"]) => approver.active.eq(true)),
      ),
    ),
    ["approver.ticket", "approver.active"],
  ],
  [
    "each of its records",
    role(
      grant("ticket.read", ({ record }) =>
        related(record, "message.ticket").every((message: Given["record"]) => message.title.eq("a")),
      ),
    ),
    ["message.title", "message.ticket"],
  ],
  [
    "the rule of another collection behind isReadable",
    {
      ...role(
        grant("message.update", ({ record }) => record.ticket.isReadable()),
        grant("ticket.read", ({ record }) => record.customer.isReadable().not()),
        grant("customer.read", ({ record }) => record.lead.isSet()),
      ),
      ...must("customer.read", ({ record }) => record.title.eq("a")),
    },
    ["ticket.customer", "customer.title", "customer.lead", "message.ticket"],
  ],
  [
    "an attribute that a grant uses",
    {
      ...role(grant("ticket.read", ({ record, principal }) => record.team.in(principal.teams))),
      ...attribute("teams", "team", ({ record, principal }) =>
        related(record, "seat.team").some((seat: Given["record"]) => seat.member.eq(principal.member)),
      ),
    },
    ["ticket.team", "seat.team", "seat.member"],
  ],
  [
    "an attribute for the record itself",
    {
      ...role(grant("team.read", ({ record, principal }) => record.id.in(principal.teams))),
      ...attribute("teams", "team", ({ record }) => record.name.eq("Red")),
    },
    ["team.name"],
  ],
  [
    "an attribute that nobody uses",
    { ...role(allow("team.read")), ...attribute("teams", "team", ({ record }) => record.name.eq("Red")) },
    [],
  ],
];
for (const [what, values, expected] of cases) {
  test(`RFC 25 rule 13: \`uses\` finds the fields of ${what}, and no other`, () => {
    assert.deepEqual(used(values).toSorted(), expected.toSorted());
  });
}

test("S-049.3: `uses` tells from which side a condition goes along a relation", () => {
  const ticketOf = { collection: app("col_approver"), field: app("fld_ticket") };
  const sidesOf = (where: Asked, right: string) => {
    const { uses } = accessIn(role(grant(right, where)));
    return [uses(ticketOf), uses(ticketOf, "from the other side")];
  };
  const none: Asked = ({ record }) =>
    related(record, "approver.ticket").none((approver: Given["record"]) => approver.active.eq(true));
  assert.deepEqual(sidesOf(none, "ticket.read"), [true, true]);
  assert.deepEqual(
    sidesOf(({ record }) => record.ticket.title.eq("a"), "approver.read"),
    [true, false],
  );
});

test("(S) S-049.3: from which side a condition looks changes nothing for reading and for changing", () => {
  const noneActive: Asked = ({ record }) =>
    related(record, "approver.ticket").none((approver: Given["record"]) => approver.active.eq(true));
  const ofFree: Asked = ({ record }) => record.ticket.title.eq("free");
  // The role has no right to an approver but to read one, and none to delete anything.
  const access = accessIn(
    role(grant("ticket.read", noneActive), grant("ticket.update", noneActive), grant("approver.read", ofFree)),
  );
  const world: World = {
    ticket: [
      { id: "t1", title: "held" },
      { id: "t2", title: "free" },
    ],
    approver: [
      { id: "a1", name: "of held", ticket: "t1", active: true },
      { id: "a2", name: "of free", ticket: "t2", active: false },
    ],
  };
  const mayChange = (title: string) => {
    const rule = access.ruleOf([ben("agent")], "ticket.update");
    const row = world["ticket"]?.find((one) => one["title"] === title) ?? assert.fail();
    const record = loaded(world, row, rule.params);
    return decide({ rule, reading: "new record", record, after: record, fields: [app("fld_title")] }).ok;
  };
  assert.deepEqual(readable(access, [ben("agent")], world), ["free"]);
  assert.deepEqual(readable(access, [ben("agent")], world, "approver"), ["of free"]);
  assert.deepEqual([mayChange("held"), mayChange("free")], [false, true]);
});

test("RFC 25 rule 13: `uses` tells the owners of a collection and of a field apart, and knows no other", () => {
  const { uses } = accessIn(role(grant("team.read", ({ record }) => record.name.eq("Red"))));
  assert.equal(uses({ collection: app("col_team"), field: app("fld_name") }), true);
  assert.equal(uses({ collection: { owner: "csat", id: "col_team" }, field: app("fld_name") }), false);
  assert.equal(uses({ collection: app("col_team"), field: { owner: "csat", id: "fld_name" } }), false);
  assert.equal(uses({ collection: app("col_nothing"), field: app("fld_name") }), false);
});

const all = (right: string, ...names: string[]) =>
  names.length === 0 ? allow(right) : allow(right, { fields: names } as never);
const named = (roles: Readonly<Record<string, readonly ReturnType<typeof allow>[]>>) =>
  Object.fromEntries(
    Object.entries(roles).map(([name, grants]) => [`a.ts ${name}`, defineRole(name, { grants: [...grants] })]),
  );
const agent = (own: string, its: string): Principal => ({
  ...{ kind: "agent", chain: [{ roles: [its] }], actsFor: { member: ids.ana, roles: [own] } },
});
const some: Asked = ({ record }) => record.team.isSet();
const title = app("fld_title");

test("RFC 25 rule 30: `wholly` needs a grant without a condition for the right, and for the field", () => {
  const access = accessIn(
    named({
      all: [all("ticket.read"), all("ticket.delete")],
      some: [grant("ticket.read", some)],
      split: [grant("ticket.read", some, { fields: ["title"] }), all("ticket.read", "lead")],
      titles: [all("ticket.update", "title")],
      checked: [allow("ticket.update", { check: some, fields: ["title"] } as never)],
    }),
  );
  const answers: [name: string, right: string, field: typeof title | undefined, isWholly: boolean][] = [
    ["all", "ticket.read", undefined, true],
    ["all", "ticket.read", title, true],
    ["all", "ticket.delete", undefined, true],
    ["all", "ticket.update", undefined, false],
    ["all", "ticket.nothing", undefined, false],
    ["all", "ticket.read", app("fld_nothing"), false],
    ["all", "ticket.read", { owner: "csat", id: "fld_title" }, false],
    ["some", "ticket.read", undefined, false],
    // Every record can be read, but not this field on each of them.
    ["split", "ticket.read", undefined, true],
    ["split", "ticket.read", title, false],
    ["split", "ticket.read", app("fld_lead"), true],
    ["titles", "ticket.update", title, true],
    ["titles", "ticket.update", app("fld_lead"), false],
    // It may change every record, but not into everything.
    ["checked", "ticket.update", title, false],
    ["nobody", "ticket.read", undefined, false],
  ];
  for (const [name, right, field, isWholly] of answers) {
    assert.equal(access.wholly([ana(name)], right, field), isWholly, `${name} ${right} ${field?.id}`);
  }
});

test("RFC 25 rule 30: `wholly` is no as soon as a restriction stands on the right, also one that all fit", () => {
  const roles = named({ all: [all("ticket.read"), all("ticket.delete")] });
  const access = accessIn({ ...roles, ...must("ticket.read", ({ record }) => record.title.isSet()) });
  assert.equal(access.wholly([ana("all")], "ticket.read"), false);
  assert.equal(access.wholly([ana("all")], "ticket.delete"), true);
});

test("RFC 25 rule 30: `wholly` needs a yes for each who asks, and nobody is no", () => {
  const access: Access = accessIn(named({ all: [all("ticket.read")], some: [grant("ticket.read", some)] }));
  const asks: [who: readonly Principal[], isWholly: boolean][] = [
    [[], false],
    [new Array(1), false],
    [[agent("all", "all")], true],
    [[agent("all", "some")], false],
    [[agent("some", "all")], false],
    [[ana("all"), ben("some")], false],
    [[ben("some"), ana("all")], false],
    [[ana("all"), ben("all")], true],
    [[ana("some", "all")], true],
  ];
  for (const [who, isWholly] of asks) {
    assert.equal(access.wholly(who, "ticket.read"), isWholly, JSON.stringify(who));
  }
});

test("RFC 25 rules 13 and 30: the role of a plugin counts like any other", () => {
  const titled = { right: "ticket.read", where: { field: "title", op: "eq", value: "a" } };
  const runsAs = { role: "csat.system", grants: ["csat.survey.read", titled] };
  const plugins = [{ key: "csat", package: "@kite/csat", mayUse: ["ticket.read"], runsAs }];
  const outcome = check({}, { plugins });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { uses, wholly } = outcome.access;
  assert.equal(uses({ collection: app("col_ticket"), field: title }), true);
  const csat: Principal = { kind: "system", roles: ["csat.system"] };
  assert.equal(wholly([csat], "csat.survey.read"), true);
  assert.equal(wholly([csat], "ticket.read"), false);
  assert.equal(wholly([ana("csat.system")], "csat.survey.read"), false);
});
