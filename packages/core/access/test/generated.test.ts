// Random grants, restrictions, people and records: `decide` answers as somebody does who goes through the grants one by
// one (RFC 22 rules 28 to 30, 32, 33 and 36). The answer here is worked out without anything from the code under test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, type Decision, decide, type Principal } from "@unpublished/access";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { ids } from "./support/desk.ts";
import { accessIn, type Given, loaded, type World } from "./support/world.ts";

const names = ["title", "billingNotes", "team"] as const;
type Name = (typeof names)[number];
type Values = Readonly<Partial<Record<Name, string>>>;
/** A text that a field has to be, or whether the ticket is of a team of whoever asks. */
type Asked = { readonly field: Name; readonly value: string } | { readonly isMine: boolean };
interface Grant {
  readonly right: "ticket.read" | "ticket.update";
  readonly where: Asked | undefined;
  readonly check: Asked | undefined;
  readonly fields: readonly Name[];
}
interface Person {
  /** Absent for a system role. */
  readonly member: string | undefined;
  readonly roles: readonly string[];
  /** For an agent, the roles of each agent from the first to the one that asks. */
  readonly chain?: readonly (readonly string[])[];
}
/** Whoever has to say yes: a person, or one agent of a chain. */
interface Side {
  readonly member: string | undefined;
  readonly roles: readonly string[];
}
/** What an app writes. */
interface App {
  readonly roles: Readonly<Record<string, readonly Grant[]>>;
  readonly must: readonly { readonly right: Grant["right"]; readonly asked: Asked }[];
}
interface Case extends App {
  readonly people: readonly Person[];
  readonly seats: readonly { readonly team: string; readonly member: string }[];
  readonly before: Values;
  readonly after: Values;
  readonly changed: readonly Name[];
}
type Pick = <T>(items: readonly T[]) => T;

/** The same numbers for the same seed (xorshift32). The high bits are used, because the low ones repeat sooner. */
function pickFrom(seed: number): Pick {
  let state = seed;
  return (items) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return items[Math.floor(((state >>> 0) / 2 ** 32) * items.length)] as (typeof items)[number];
  };
}

const askedFrom = (pick: Pick): Asked =>
  pick([true, false])
    ? { isMine: pick([true, false]) }
    : { field: pick(["title", "billingNotes"]), value: pick(["a", "b"]) };
const someFrom = (pick: Pick) => names.filter(() => pick([true, true, false]));

function appFrom(pick: Pick): App {
  const right = () => pick(["ticket.read", "ticket.update", "ticket.update"] as const);
  const grant = (one: Grant["right"]): Grant => {
    const check = one === "ticket.update" && pick([true, false]) ? askedFrom(pick) : undefined;
    return {
      right: one,
      where: pick([true, true, false]) ? askedFrom(pick) : undefined,
      check,
      fields: someFrom(pick),
    };
  };
  const grants = () => Array.from({ length: pick([1, 2, 3, 4]) }, () => grant(right()));
  return {
    roles: { x: grants(), y: grants(), z: grants() },
    must: pick([true, false, false]) ? [{ right: right(), asked: askedFrom(pick) }] : [],
  };
}

function caseFrom(pick: Pick, app: App): Case {
  const values = (): Values => {
    const title = pick(["a", "a", "b", undefined]);
    const billingNotes = pick(["a", "a", "b", undefined]);
    const team = pick([ids.red, ids.red, ids.blue, undefined]);
    return { ...(title && { title }), ...(billingNotes && { billingNotes }), ...(team && { team }) };
  };
  const held = () => ["x", "y", "z"].filter(() => pick([true, true, false]));
  const person = (member: string): Person => {
    const length = pick([0, 0, 1, 2, 3, 3]);
    return length > 0
      ? { member, roles: held(), chain: Array.from({ length }, held) }
      : { member: pick([true, true, false]) ? member : undefined, roles: held() };
  };
  const pairs = [ids.red, ids.blue].flatMap((team) => [ids.ana, ids.ben].map((member) => ({ team, member })));
  return {
    ...app,
    people: pick([true, true, false]) ? [person(ids.ana)] : [person(ids.ana), person(ids.ben)],
    seats: pairs.filter(() => pick([true, false])),
    before: values(),
    after: values(),
    changed: someFrom(pick),
  };
}

const sidesOf = ({ people }: Case): readonly Side[] =>
  people.flatMap(({ member, roles, chain = [] }) => [roles, ...chain].map((own) => ({ member, roles: own })));

/** Rule 13 of RFC 21: nobody knows whose a ticket without a team is, a team without a seat, or who asks without a member. */
function fits(asked: Asked | undefined, record: Values, { member }: Side, { seats }: Case): boolean {
  if (asked === undefined || "field" in asked) {
    return asked === undefined || record[asked.field] === asked.value;
  }
  const inTeam = seats.filter(({ team }) => team === record.team);
  return member !== undefined && inTeam.length > 0 && inTeam.some((seat) => seat.member === member) === asked.isMine;
}

function expected(one: Case, sides = sidesOf(one)): Decision {
  const { roles, before, after, changed, must } = one;
  const grantsOf = (side: Side, right: Grant["right"]) =>
    side.roles.flatMap((role) => roles[role] ?? []).filter((grant) => grant.right === right);
  const isMet = (right: Grant["right"], record: Values) =>
    must.every((each) => each.right !== right || sides.every((side) => fits(each.asked, record, side, one)));
  const isRead = (side: Side) => grantsOf(side, "ticket.read").some(({ where }) => fits(where, before, side, one));
  if (!sides.every(isRead) || !isMet("ticket.read", before)) {
    return { ok: false, code: "data.not_found" };
  }
  const useful = sides.map((side) =>
    grantsOf(side, "ticket.update").filter(
      ({ where, check }) => fits(where, before, side, one) && fits(check ?? where, after, side, one),
    ),
  );
  if (useful.some((grants) => grants.length === 0)) {
    return { ok: false, code: "access.denied" };
  }
  if (!isMet("ticket.update", before) || !isMet("ticket.update", after)) {
    return { ok: false, code: "access.restricted", message: "no" };
  }
  const isCovered = (name: Name) => useful.every((grants) => grants.some(({ fields }) => fields.includes(name)));
  const fields = changed.filter((name) => !isCovered(name)).map((name) => ({ owner: "app", id: `fld_${name}` }));
  return fields.length === 0 ? { ok: true } : { ok: false, code: "access.field_denied", fields };
}

const mine = defineAttribute("teams", {
  from: "team",
  where: (({ record, principal }: Given) =>
    related(record, "seat.team").some((seat) => seat.member.eq(principal.member))) as never,
});

function written(asked: Asked) {
  if ("field" in asked) {
    return ({ record }: Given) => record[asked.field].eq(asked.value);
  }
  return asked.isMine
    ? ({ record, principal }: Given) => record.team.in(principal.teams)
    : ({ record, principal }: Given) => record.team.in(principal.teams).not();
}

function accessFrom({ roles, must }: App): Access {
  const allowed = ({ right, where, check, fields }: Grant) =>
    allow(right, { ...(where && { where: written(where) }), ...(check && { check: written(check) }), fields } as never);
  return accessIn({
    ...Object.fromEntries(
      Object.entries(roles).map(([name, grants]) => [
        `a.ts ${name}`,
        defineRole(name, { grants: grants.map(allowed) }),
      ]),
    ),
    ...Object.fromEntries(
      must.map(({ right, asked }, at) => [
        `b.ts must${at}`,
        defineRestriction(right, { must: written(asked) as never, message: "no" }),
      ]),
    ),
    "c.ts teams": mine,
  });
}

function principalOf({ member, roles, chain }: Person): Principal {
  if (member === undefined) {
    return { kind: "system", roles };
  }
  return chain === undefined
    ? { kind: "member", member, roles }
    : { kind: "agent", chain: chain.map((own) => ({ roles: own })), actsFor: { member, roles } };
}

function actual({ ruleOf }: Access, { people, seats, before, after, changed }: Case): Decision {
  const principals = people.map(principalOf);
  const rule = ruleOf(principals, "ticket.update");
  const world: World = { team: [{ id: ids.red }, { id: ids.blue }], seat: seats };
  const record = (values: Values) => loaded(world, { id: "t", ...values }, rule.params);
  return decide({
    ...{ rule, reading: ruleOf(principals, "ticket.read"), record: record(before), after: record(after) },
    fields: changed.map((name) => ({ owner: "app", id: `fld_${name}` })),
  });
}

/** The same with a chain that ends earlier for each agent, down to its person alone. */
const withShorterChains = (one: Case): readonly Case[] =>
  [0, 1, 2].map((length) => ({
    ...one,
    people: one.people.map(({ member, roles, chain }) =>
      chain === undefined || length === 0 ? { member, roles } : { member, roles, chain: chain.slice(0, length) },
    ),
  }));

/** The same case where "not one of my teams" fits nothing. */
function withoutNot(one: Case): Case {
  const never = (asked: Asked | undefined): Asked | undefined =>
    asked !== undefined && "isMine" in asked && !asked.isMine ? { field: "title", value: "never" } : asked;
  const grants = (all: readonly Grant[]) =>
    all.map((grant) => ({ ...grant, where: never(grant.where), check: never(grant.check) }));
  return { ...one, roles: Object.fromEntries(Object.entries(one.roles).map(([name, all]) => [name, grants(all)])) };
}

/** What has to come up often enough: each answer, and each condition that alone decides. */
function kindsOf(one: Case, answer: Decision): string[] {
  const { people, must } = one;
  const sides = sidesOf(one);
  const chain = people.length === 1 ? people[0]?.chain : undefined;
  const known = people.map((person) => ({ ...person, member: person.member ?? ids.ana }));
  const kinds: [kind: string, isThere: boolean][] = [
    [`${people.length} ${answer.ok ? "yes" : answer.code}`, true],
    [`agent ${answer.ok ? "yes" : answer.code}`, chain !== undefined],
    ...["person", "first agent", "middle agent", "last agent"].map((who, at): [string, boolean] => [
      `only the ${who} refuses`,
      !answer.ok &&
        chain?.length === 3 &&
        expected(
          one,
          sides.filter((_, index) => index !== at),
        ).ok,
    ]),
    ["yes without a member", answer.ok && people.some(({ member }) => member === undefined)],
    ["only an attribute under `not` opens", answer.ok && !expected(withoutNot(one)).ok],
    ["only a restriction refuses", !answer.ok && must.length > 0 && expected({ ...one, must: [] }).ok],
    ["only a missing member refuses", !answer.ok && expected({ ...one, people: known }).ok],
  ];
  return kinds.filter(([, isThere]) => isThere).map(([kind]) => kind);
}

test("RFC 22 rules 28 to 36: 3,000 random cases, each compared with an answer grant by grant", () => {
  const pick = pickFrom(20_261_223);
  const seen = new Map<string, number>();
  for (let index = 0; index < 3000; index += 10) {
    const app = appFrom(pick);
    const access = accessFrom(app);
    for (const one of Array.from({ length: 10 }, () => caseFrom(pick, app))) {
      const answer = expected(one);
      assert.deepEqual(actual(access, one), answer, JSON.stringify(one));
      // Without any answer worked out here: what an agent gets, its person gets alone, and each agent before it.
      for (const shorter of answer.ok ? withShorterChains(one) : []) {
        assert.deepEqual(actual(access, shorter), { ok: true }, JSON.stringify(one));
      }
      for (const kind of kindsOf(one, answer)) {
        seen.set(kind, (seen.get(kind) ?? 0) + 1);
      }
    }
  }
  const answers = ["yes", "data.not_found", "access.denied", "access.restricted", "access.field_denied"];
  const alone = ["person refuses", "first agent refuses", "middle agent refuses", "last agent refuses"];
  const needed = [
    ...answers.flatMap((answer) => [`1 ${answer}`, `2 ${answer}`, `agent ${answer}`]),
    ...alone.map((what) => `only the ${what}`),
    ...["only a restriction refuses", "only a missing member refuses", "only an attribute under `not` opens"],
    "yes without a member",
  ];
  assert.deepEqual(
    needed.filter((kind) => (seen.get(kind) ?? 0) < 5),
    [],
    JSON.stringify([...seen]),
  );
});
