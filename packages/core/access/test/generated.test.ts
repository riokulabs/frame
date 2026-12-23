// Random grants, restrictions, people and records: `decide` answers as somebody does who goes through the grants one by
// one (RFC 22 rules 28 to 30, 32, 33 and 36). The answer here is worked out without anything from the code under test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Decision, decide, type Principal } from "@unpublished/access";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { ana, ben, ids } from "./support/desk.ts";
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
}
interface Case {
  readonly roles: Readonly<Record<string, readonly Grant[]>>;
  readonly people: readonly Person[];
  readonly seats: readonly { readonly team: string; readonly member: string }[];
  readonly before: Values;
  readonly after: Values;
  readonly changed: readonly Name[];
  readonly must: readonly { readonly right: Grant["right"]; readonly asked: Asked }[];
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

function caseFrom(pick: Pick): Case {
  const asked = (): Asked =>
    pick([true, false])
      ? { isMine: pick([true, false]) }
      : { field: pick(["title", "billingNotes"]), value: pick(["a", "b"]) };
  const values = (): Values => {
    const title = pick(["a", "a", "b", undefined]);
    const billingNotes = pick(["a", "a", "b", undefined]);
    const team = pick([ids.red, ids.red, ids.blue, undefined]);
    return { ...(title && { title }), ...(billingNotes && { billingNotes }), ...(team && { team }) };
  };
  const some = () => names.filter(() => pick([true, true, false]));
  const grant = (): Grant => {
    const right = pick(["ticket.read", "ticket.update", "ticket.update"] as const);
    const check = right === "ticket.update" && pick([true, false]) ? asked() : undefined;
    return { right, where: pick([true, true, false]) ? asked() : undefined, check, fields: some() };
  };
  const grants = () => Array.from({ length: pick([1, 2, 3, 4]) }, grant);
  const person = (member: string): Person => ({
    member: pick([true, true, true, false]) ? member : undefined,
    roles: ["x", "y", "z"].filter(() => pick([true, true, false])),
  });
  const pairs = [ids.red, ids.blue].flatMap((team) => [ids.ana, ids.ben].map((member) => ({ team, member })));
  const must = () => ({ right: pick(["ticket.read", "ticket.update", "ticket.update"] as const), asked: asked() });
  return {
    roles: { x: grants(), y: grants(), z: grants() },
    people: pick([true, true, false]) ? [person(ids.ana)] : [person(ids.ana), person(ids.ben)],
    seats: pairs.filter(() => pick([true, false])),
    before: values(),
    after: values(),
    changed: some(),
    must: pick([true, false, false]) ? [must()] : [],
  };
}

/** Rule 13 of RFC 21: nobody knows whose a ticket without a team is, a team without a seat, or who asks without a member. */
function fits(asked: Asked | undefined, record: Values, { member }: Person, { seats }: Case): boolean {
  if (asked === undefined || "field" in asked) {
    return asked === undefined || record[asked.field] === asked.value;
  }
  const inTeam = seats.filter(({ team }) => team === record.team);
  return member !== undefined && inTeam.length > 0 && inTeam.some((seat) => seat.member === member) === asked.isMine;
}

function expected(one: Case): Decision {
  const { roles, people, before, after, changed, must } = one;
  const grantsOf = (person: Person, right: Grant["right"]) =>
    person.roles.flatMap((role) => roles[role] ?? []).filter((grant) => grant.right === right);
  const isMet = (right: Grant["right"], record: Values) =>
    must.every((each) => each.right !== right || people.every((person) => fits(each.asked, record, person, one)));
  const isRead = (person: Person) =>
    grantsOf(person, "ticket.read").some(({ where }) => fits(where, before, person, one));
  if (!people.every(isRead) || !isMet("ticket.read", before)) {
    return { ok: false, code: "data.not_found" };
  }
  const useful = people.map((person) =>
    grantsOf(person, "ticket.update").filter(
      ({ where, check }) => fits(where, before, person, one) && fits(check ?? where, after, person, one),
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

function actual({ roles, people, seats, before, after, changed, must }: Case): Decision {
  const allowed = ({ right, where, check, fields }: Grant) =>
    allow(right, { ...(where && { where: written(where) }), ...(check && { check: written(check) }), fields } as never);
  const { ruleOf } = accessIn({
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
  const principals = people.map(({ member, roles: held }, index): Principal => {
    return member === undefined ? { kind: "system", roles: held } : (index === 0 ? ana : ben)(...held);
  });
  const rule = ruleOf(principals, "ticket.update");
  const world: World = { team: [{ id: ids.red }, { id: ids.blue }], seat: seats };
  return decide({
    ...{ rule, reading: ruleOf(principals, "ticket.read") },
    ...{
      record: loaded(world, { id: "t", ...before }, rule.params),
      after: loaded(world, { id: "t", ...after }, rule.params),
    },
    fields: changed.map((name) => ({ owner: "app", id: `fld_${name}` })),
  });
}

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
  const known = people.map((person) => ({ ...person, member: person.member ?? ids.ana }));
  const kinds: [kind: string, isThere: boolean][] = [
    [`${people.length} ${answer.ok ? "yes" : answer.code}`, true],
    ["yes without a member", answer.ok && people.some(({ member }) => member === undefined)],
    ["only an attribute under `not` opens", answer.ok && !expected(withoutNot(one)).ok],
    ["only a restriction refuses", !answer.ok && must.length > 0 && expected({ ...one, must: [] }).ok],
    ["only a missing member refuses", !answer.ok && expected({ ...one, people: known }).ok],
  ];
  return kinds.filter(([, isThere]) => isThere).map(([kind]) => kind);
}

test("RFC 22 rules 28 to 36: 600 random cases, each compared with an answer grant by grant", () => {
  const pick = pickFrom(20_261_223);
  const seen = new Map<string, number>();
  for (let index = 0; index < 600; index += 1) {
    const one = caseFrom(pick);
    const answer = expected(one);
    assert.deepEqual(actual(one), answer, `case ${index}: ${JSON.stringify(one)}`);
    for (const kind of kindsOf(one, answer)) {
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }
  }
  const answers = ["yes", "data.not_found", "access.denied", "access.restricted", "access.field_denied"];
  const alone = ["a restriction refuses", "a missing member refuses", "an attribute under `not` opens"];
  const needed = [
    ...answers.flatMap((answer) => [`1 ${answer}`, `2 ${answer}`]),
    ...alone.map((what) => `only ${what}`),
    "yes without a member",
  ];
  assert.deepEqual(
    needed.filter((kind) => (seen.get(kind) ?? 0) < 5),
    [],
    JSON.stringify([...seen]),
  );
});
