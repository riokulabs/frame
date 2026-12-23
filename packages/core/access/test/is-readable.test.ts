// `record.ticket.isReadable()` stands for the whole rule of the ticket (RFC 22 rules 14, 28 and 31).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, decide, type Principal } from "@unpublished/access";
import type { Plain } from "@unpublished/conditions";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { ana, ben, catalog, check, ids } from "./support/desk.ts";
import { accessIn, app, type Given, loaded, model, readable, teams, type World } from "./support/world.ts";

const where = (asked: (given: Given) => unknown) => ({ where: asked }) as never;
const role = (name: string, ...grants: ReturnType<typeof allow>[]) => ({
  [`a.ts ${name}`]: defineRole(name, { grants }),
});
const must = (right: string, asked: (given: Given) => unknown) => ({
  [`b.ts ${right}`]: defineRestriction(right, { must: asked as never, message: "no" }),
});
const follows = where(({ record }) => record.ticket.isReadable());
const hidden = where(({ record }) => record.ticket.isReadable().not());
const reads = allow("message.read", follows);
const mine = where(({ record, principal }) => record.lead.eq(principal.member));
const messages = (access: Access, list: readonly Principal[], world = desk) => readable(access, list, world, "message");
const system = (...roles: string[]): Principal => ({ kind: "system", roles });
const agent = (own: string[], ...chain: string[][]): Principal => ({
  ...{ kind: "agent", chain: chain.map((roles) => ({ roles })), actsFor: { member: ids.ana, roles: own } },
});

const id = (number: number) => `0197f0c2-0000-7000-8000-${String(number).padStart(12, "0")}`;
/** One ticket of Ana with a customer of Ben, one the other way round, one that is deleted, and a message for each. */
const desk: World = {
  customer: [
    { id: id(1), title: "of Ana", lead: ids.ana },
    { id: id(2), title: "of Ben", lead: ids.ben },
  ],
  ticket: [
    { id: id(11), title: "a", lead: ids.ana, customer: id(2) },
    { id: id(12), title: "b", lead: ids.ben, customer: id(1) },
    { id: id(13), title: "a", lead: ids.ana, customer: id(1), gone: "yes" },
  ],
  message: [
    { id: id(21), title: "to a", ticket: id(11), lead: ids.ana },
    { id: id(22), title: "to b", ticket: id(12), lead: ids.ana },
    { id: id(23), title: "to a deleted one", ticket: id(13), lead: ids.ana },
    { id: id(24), title: "to none", lead: ids.ana },
  ],
};

test("RFC 22 rule 14: the rule for a message holds every grant and every restriction of its ticket", () => {
  const access = accessIn({
    ...role(
      "agent",
      allow(
        "ticket.read",
        where(({ record, principal }) => record.team.in(principal.teams)),
      ),
      reads,
    ),
    ...must("ticket.read", ({ record, principal }) =>
      record.confidential.eq(false).or(record.lead.eq(principal.member)),
    ),
    "c.ts teams": defineAttribute("teams", {
      from: "team",
      where: (({ record, principal }: Given) =>
        related(record, "seat.team").some((seat) => seat.member.eq(principal.member))) as never,
    }),
  });
  const shown: Plain = { field: app("fld_gone"), op: "isEmpty", form: "text" };
  const some = (relation: object, collection: string, asked: object) => ({
    ...{ relation, collection: app(collection), some: { and: [shown, asked] } },
  });
  const isAna = (name: string) => ({ field: app(name), op: "eq", value: { param: "member" }, form: "id" });
  const seat = some({ from: { collection: app("col_seat"), field: app("fld_team") } }, "col_seat", isAna("fld_member"));
  const open = { field: app("fld_confidential"), op: "eq", value: false, form: "boolean" };
  assert.deepEqual(access.ruleOf([ana("agent")], "message.read").sides[0]?.parts[0]?.before, {
    ...some({ to: app("fld_ticket") }, "col_ticket", {
      and: [{ or: [some({ to: app("fld_team") }, "col_team", seat)] }, { or: [open, isAna("fld_lead")] }],
    }),
  });
});

test("RFC 22 rule 14: one grant of the ticket is enough, of any role that somebody has, and without one nothing fits", () => {
  const titled = (title: string) =>
    allow(
      "ticket.read",
      where(({ record }) => record.title.eq(title)),
    );
  const access = accessIn({
    ...role("both", titled("a"), titled("b"), reads),
    ...role("a", titled("a"), reads),
    ...role("b", titled("b")),
    ...role("none", reads),
    ...role("not", allow("message.read", hidden)),
  });
  assert.deepEqual(messages(access, [ana("both")]), ["to a", "to b"]);
  assert.deepEqual(messages(access, [ana("a")]), ["to a"]);
  assert.deepEqual(messages(access, [ana("a", "b")]), ["to a", "to b"]);
  assert.deepEqual(messages(access, [ana("none")]), []);
  // A ticket that is deleted or absent is unknown, also under `not` (RFC 21 rules 13, 14 and 16).
  assert.deepEqual(messages(access, [ana("not")]), ["to a", "to b"]);
  assert.deepEqual(messages(access, [ana("not", "b")]), ["to a"]);
});

test("RFC 22 rule 14: three levels, each with its own restriction and the ID of whoever asks", () => {
  const chained = allow(
    "ticket.read",
    where(({ record }) => record.customer.isReadable()),
  );
  const all = role("all", allow("customer.read"), chained, reads);
  const ofCustomer = must("customer.read", ({ record, principal }) => record.lead.eq(principal.member));
  const access = accessIn({ ...all, ...ofCustomer });
  assert.deepEqual(messages(access, [ana("all")]), ["to b"]);
  assert.deepEqual(messages(access, [ben("all")]), ["to a"]);
  assert.deepEqual(messages(accessIn(all), [ana("all")]), ["to a", "to b"]);
  // Each with an ID of its own, in both orders, and in what `not` turns around.
  for (const list of [
    [ana("all"), ben("all")],
    [ben("all"), ana("all")],
  ]) {
    assert.deepEqual(messages(access, list), []);
  }
  const except = accessIn({ ...role("all", allow("ticket.read", mine), allow("message.read", hidden)) });
  assert.deepEqual(messages(except, [ana("all")]), ["to b"]);
  assert.deepEqual(messages(except, [ana("all"), ben("all")]), []);
  assert.deepEqual(messages(except, [ben("all"), ana("all")]), []);
});

test("RFC 22 rule 14: it asks for the record at the end of the path, and not for those on the way", () => {
  const customer = where(({ record }) => record.ticket.customer.isReadable());
  const only = (name: "ticket" | "customer") =>
    accessIn(role("one", allow(`${name}.read`), allow("message.read", customer)));
  assert.deepEqual(messages(only("ticket"), [ana("one")]), []);
  assert.deepEqual(messages(only("customer"), [ana("one")]), ["to a", "to b"]);
  // Customers by their tickets: the ticket of the first one is in Blue, that of the second one in Red.
  const { ticket: tickets = [], ...others } = desk;
  const { team = [] } = teams;
  const inTeams: World = {
    ...{ ...others, team },
    ticket: tickets.map((one, at) => ({ ...one, team: at === 0 ? ids.red : ids.blue })),
  };
  const red = allow(
    "team.read",
    where(({ record }) => record.name.eq("Red")),
  );
  for (const [word, expected] of [
    ["some", "of Ben"],
    ["every", "of Ben"],
    ["none", "of Ana"],
  ] as const) {
    const byTickets = where(({ record }) => related(record, "ticket.customer")[word]((one) => one.team.isReadable()));
    const access = accessIn(role("one", red, allow("ticket.read", mine), allow("customer.read", byTickets)));
    assert.deepEqual(readable(access, [ana("one")], inTeams, "customer"), [expected]);
  }
});

test("RFC 22 rule 14: a relation to a member is never readable, because no role can say so", () => {
  const access = accessIn(
    role(
      "one",
      allow(
        "message.read",
        where(({ record }) => record.lead.isReadable()),
      ),
    ),
  );
  assert.deepEqual(messages(access, [ana("one")], { ...desk, member: [{ id: ids.ana }] }), []);
});

test("RFC 22 rule 14: for `create` and in `check` it asks for the ticket that the message will have", () => {
  const readsA = allow(
    "ticket.read",
    where(({ record }) => record.title.eq("a")),
  );
  const { ruleOf } = accessIn(
    role(
      "one",
      ...[readsA, allow("ticket.update"), allow("message.read"), allow("message.create", follows)],
      allow("message.update", {
        check: ({ record }: Given) => record.ticket.isReadable(),
        fields: ["ticket"],
      } as never),
    ),
  );
  const answer = (right: string, before: string, after?: string) => {
    const rule = ruleOf([ana("one")], right);
    const record = (ticket: string) => loaded(desk, { id: "m", ticket }, rule.params);
    const reading = right === "message.create" ? ("new record" as const) : ruleOf([ana("one")], "message.read");
    const changed = after === undefined ? ("no change" as const) : record(after);
    const fields = after === undefined ? [] : [app("fld_ticket")];
    return decide({ rule, reading, record: record(before), after: changed, fields }).ok;
  };
  assert.deepEqual([answer("message.create", id(11)), answer("message.create", id(12))], [true, false]);
  assert.deepEqual([answer("message.update", id(12), id(11)), answer("message.update", id(11), id(12))], [true, false]);
});

test("RFC 22 rules 14, 28 and 31: each side asks for itself, in a grant, in a restriction and below `not`", () => {
  const some = allow("ticket.read", mine);
  const either = where(({ record }) => record.title.eq("x").or(record.ticket.isReadable().not()));
  const roles = {
    ...role("all", allow("ticket.read")),
    ...role("own", some),
    ...role("grant0", allow("message.read", follows)),
    ...role("grant1", allow("message.read", hidden)),
    ...role("or", allow("message.read", either)),
    ...role("any", allow("message.read")),
  };
  const inGrant = accessIn(roles);
  // The agent may read every ticket and its person only hers, and the other way round.
  for (const [own, its] of [
    ["own", "all"],
    ["all", "own"],
  ] as const) {
    const asked = (name: string) => messages(inGrant, [agent([own, name], [its, name])]);
    assert.deepEqual(asked("grant0"), ["to a"]);
    // What one side can read is hidden from no one, so nobody gets "not readable" from the other side.
    assert.deepEqual([asked("grant1"), asked("or")], [[], []]);
  }
  assert.deepEqual(messages(inGrant, [agent(["own", "grant1"], ["own", "grant1"])]), ["to b"]);
  const restricted = accessIn({ ...roles, ...must("message.read", ({ record }) => record.ticket.isReadable()) });
  const turned = accessIn({ ...roles, ...must("message.read", ({ record }) => record.ticket.isReadable().not()) });
  assert.deepEqual(messages(restricted, [ana("any", "all"), system("any")]), []);
  assert.deepEqual(messages(restricted, [ana("any", "all"), system("any", "all")]), ["to a", "to b"]);
  for (const [own, its] of [
    [["any", "all"], ["any"]],
    [["any"], ["any", "all"]],
  ] as const) {
    assert.deepEqual(messages(restricted, [agent([...own], [...its])]), []);
    assert.deepEqual(messages(turned, [agent([...own], [...its])]), []);
  }
  assert.deepEqual(messages(turned, [agent(["any"], ["any"])]), ["to a", "to b"]);
});

test("RFC 22 rules 14 and 18: a restriction asks what the plugin may read, and not the app or the member beside it", () => {
  const csat = (...grants: string[]) => {
    const outcome = check(
      {
        ...role("all", allow("ticket.read"), allow("message.read")),
        ...must("message.read", ({ record }) => record.ticket.isReadable()),
      },
      {
        ...{ model, catalog, shown: () => ({ and: [] }) },
        plugins: [{ key: "csat", package: "@kite/csat", runsAs: { role: "csat.system", grants }, mayUse: grants }],
      },
    );
    assert.ok(outcome.ok, JSON.stringify(outcome));
    return outcome.access;
  };
  const without = csat("message.read");
  assert.deepEqual(messages(without, [system("csat.system")]), []);
  assert.deepEqual(messages(without, [ana("all"), system("csat.system")]), []);
  assert.equal(messages(csat("message.read", "ticket.read"), [system("csat.system")]).length, 3);
});

test("RFC 22 rules 5 and 14: an attribute may say it too", () => {
  const access = accessIn({
    ...role(
      "one",
      allow("customer.read", mine),
      allow(
        "ticket.read",
        where(({ record, principal }) => record.id.in(principal.open)),
      ),
    ),
    "c.ts open": defineAttribute("open", {
      from: "ticket",
      where: (({ record }: Given) => record.customer.isReadable()) as never,
    }),
  });
  assert.deepEqual(readable(access, [ana("one")], desk), ["b", "a"]);
  assert.deepEqual(readable(access, [ben("one")], desk), ["a"]);
});
