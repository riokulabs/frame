// Whether a rule names the member, and who stands in for people with the same roles (RFC 22 rules 27, 31, 32 and 52 to 54).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Principal, withoutMember } from "@unpublished/access";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { ana, ben, ids } from "./support/desk.ts";
import { accessIn, type Given, readable, teams, type World } from "./support/world.ts";

type Asked = (given: Given) => unknown;
const grant = (right: string, where?: Asked, more: object = {}) =>
  allow(right, { ...(where && { where }), ...more } as never);
const role = (...grants: ReturnType<typeof allow>[]) => ({ "a.ts agent": defineRole("agent", { grants }) });
const must = (right: string, asked: Asked) => ({
  [`b.ts ${right}`]: defineRestriction(right, { must: asked as never, message: "no" }),
});
const attribute = (name: string, where: Asked) => ({
  [`c.ts ${name}`]: defineAttribute(name, { from: "team", where: where as never }),
});
const mine: Asked = ({ record, principal }) => record.lead.eq(principal.member);
const sits: Asked = ({ record, principal }) =>
  related(record, "seat.team").some((seat) => seat.member.eq(principal.member));
const titled: Asked = ({ record }) => record.title.eq("a");

test("(S) a rule says that it names the member, wherever that stands", () => {
  const all = grant("ticket.read");
  const messages: Asked = ({ record }) => record.ticket.isReadable();
  const naming: Readonly<Record<string, readonly [right: string, values: object]>> = {
    directly: ["ticket.read", role(grant("ticket.read", mine))],
    "under not": [
      "ticket.read",
      role(grant("ticket.read", ({ record, principal }) => record.lead.eq(principal.member).not())),
    ],
    "beside another grant": ["ticket.read", role(all, grant("ticket.read", mine))],
    "behind a relation": [
      "ticket.read",
      role(grant("ticket.read", ({ record, principal }) => record.customer.lead.eq(principal.member))),
    ],
    "behind none": [
      "team.read",
      role(
        grant("team.read", ({ record, principal }) =>
          related(record, "seat.team").none((seat) => seat.member.eq(principal.member)),
        ),
      ),
    ],
    "in a restriction": ["ticket.read", { ...role(all), ...must("ticket.read", mine) }],
    "in an attribute": [
      "ticket.read",
      {
        ...role(grant("ticket.read", ({ record, principal }) => record.team.in(principal.teams))),
        ...attribute("teams", sits),
      },
    ],
    "in what isReadable stands for": [
      "message.read",
      role(grant("ticket.read", mine), grant("message.read", messages)),
    ],
    "in a restriction that isReadable stands for": [
      "message.read",
      { ...role(all, grant("message.read", messages)), ...must("ticket.read", mine) },
    ],
    "after a change": ["ticket.update", role(grant("ticket.update", titled, { check: mine }))],
  };
  const named = Object.entries(naming).filter(
    ([, [right, values]]) => accessIn(values as never).ruleOf([ana("agent")], right).namesMember,
  );
  assert.deepEqual(
    named.map(([where]) => where),
    Object.keys(naming),
  );
  const others = {
    ...role(
      ...[all, grant("ticket.update", titled), grant("message.read", messages)],
      grant("team.read", ({ record, principal }) => record.id.in(principal.blue)),
    ),
    ...attribute("blue", ({ record }) => record.name.eq("Blue")),
    ...must("ticket.read", titled),
  };
  const { ruleOf } = accessIn(others);
  for (const right of ["ticket.read", "ticket.update", "message.read", "team.read", "ticket.delete"]) {
    assert.equal(ruleOf([ana("agent")], right).namesMember, false, right);
  }
});

test("(S) without its member, each side keeps its roles, and nobody gets more than before", () => {
  const person = { member: ids.ana, roles: ["b", "a", "b"] };
  const chain = [{ roles: ["c"] }, { roles: [] }];
  const agent = (more: object) => ({ kind: "agent", chain, actsFor: person, ...more }) as unknown as Principal;
  const service = (...roles: string[]) => ({ kind: "service", roles });
  const cases: readonly (readonly [readonly Principal[], readonly object[]])[] = [
    [[ana("b", "a", "b")], [service("a", "b")]],
    [
      [{ kind: "system", roles: ["a"] }, ben()],
      [{ kind: "system", roles: ["a"] }, service()],
    ],
    [[agent({})], [service("a", "b"), service("c"), service()]],
    // Whoever may do nothing stays so, and nobody stays nobody.
    [[agent({ actsFor: undefined })], [service()]],
    [[agent({ actsFor: { roles: ["a"] } })], [service()]],
    [[agent({ chain: [] })], [service()]],
    [[agent({ chain: [...chain, ...chain] })], [service()]],
    [
      [undefined as unknown as Principal, ana("a")],
      [service(), service("a")],
    ],
    [[], []],
  ];
  for (const [given, expected] of cases) {
    assert.deepEqual(withoutMember(given), expected);
  }
  assert.equal(accessIn(role(grant("ticket.read"))).ruleOf(withoutMember([]), "ticket.read").never, true);
});

test("(S) what compares with the member gives nothing to whoever stands in, also under not and none", () => {
  const world: World = {
    ...teams,
    ticket: [
      { id: ids.red, title: "of Ana", lead: ids.ana },
      { id: ids.blue, title: "of Ben", lead: ids.ben },
      { id: "0197f0c2-0000-7000-8000-000000000099", title: "of nobody" },
    ],
  };
  const conditions: readonly Asked[] = [mine, ({ record, principal }) => record.lead.eq(principal.member).not()];
  for (const where of conditions) {
    const access = accessIn(role(grant("ticket.read", where)));
    assert.deepEqual(readable(access, withoutMember([ana("agent")]), world), []);
  }
  const free: Asked = ({ record, principal }) =>
    related(record, "seat.team").none((seat) => seat.member.eq(principal.member));
  const access = accessIn(role(grant("team.read", free)));
  assert.ok(readable(access, [ana("agent")], world, "team").length > 0);
  assert.deepEqual(readable(access, withoutMember([ana("agent")]), world, "team"), []);
});
