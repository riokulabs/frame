// Attributes such as "my teams" (RFC 22 rules 2, 5, 13, 16 and 33).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineAttribute, defineRole, related } from "@unpublished/contracts";
import { ana, ids, problemsOf } from "./support/desk.ts";
import { accessIn, checkIn, type Given, readable, teams, type World } from "./support/world.ts";

const attribute = (name: string, from: string, where: unknown) => defineAttribute(name, { from, where } as never);
const sits = ({ record, principal }: Given) =>
  related(record, "seat.team").some((seat) => seat.member.eq(principal.member));
const mine = attribute("teams", "team", sits);
const blue = attribute("blue", "team", ({ record }: Given) => record.name.eq("Blue"));
const agent = (where: unknown, right = "ticket.read") =>
  defineRole("agent", { grants: [allow(right, { where } as never)] });

test("RFC 22 rules 2, 5 and 23: every mistake in an attribute, also if no role uses it", () => {
  const values = {
    "a.ts one": attribute("member", "team", sits),
    "a.ts two": attribute("Teams", "team", sits),
    "a.ts three": attribute("a-b", "team", sits),
    "a.ts four": attribute("a".repeat(41), "team", sits),
    "b.ts from": attribute("from", "teem", sits),
    "b.ts other": attribute("other", "team", ({ record, principal }: Given) => record.id.in(principal.from)),
    "b.ts wrong": attribute("wrong", "team", ({ record }: Given) => record.nome.eq("a")),
    "b.ts empty": defineAttribute("empty", {} as never),
    "b.ts late": defineAttribute("late", { from: undefined, where: sits } as never),
    "b.ts none": defineAttribute("none", undefined as never),
    "b.ts more": defineAttribute("more", { from: "team", where: sits, to: "a" } as never),
    "b.ts same": attribute("same", "team", sits),
    "c.ts same": attribute("same", "team", sits),
    // They have a mistake, and are said to have it only where they are written.
    "c.ts agent": agent(({ record, principal }: Given) =>
      record.team.in(principal.wrong).or(record.team.in(principal.from), record.lead.eq(principal.member)),
    ),
  };
  const shape = "start with a small letter. Then come letters and digits, 40 characters at most.";
  const problem = (where: string | string[], message: string, fix: string) => ({
    ...{ code: "access.invalid_rule", message, where: [where].flat(), fix },
  });
  const names = '"name", "gone", "id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"';
  const problems = problemsOf(checkIn(values));
  const missing = "The condition is missing.";
  const whose = "write the name of the collection whose records it stands for.";
  assert.deepEqual(problems, [
    problem("access/a.ts: one: name", 'The name "member" stands for the member who asks.', "take another name."),
    problem("access/a.ts: two: name", '"Teams" cannot be the name of an attribute.', shape),
    problem("access/a.ts: three: name", '"a-b" cannot be the name of an attribute.', shape),
    problem("access/a.ts: four: name", `"${"a".repeat(41)}" cannot be the name of an attribute.`, shape),
    problem("access/b.ts: from: from", 'There is no collection "teem".', whose),
    problem(
      "access/b.ts: other: where.value",
      "An attribute cannot use principal.from, only `principal.member`.",
      "write its condition here again.",
    ),
    problem(
      "access/b.ts: wrong: where.field",
      `"nome" cannot stand here. Expected: one of these: ${names}.`,
      "correct this part of the condition.",
    ),
    problem("access/b.ts: empty: from", "The collection is missing.", whose),
    problem("access/b.ts: empty: where", missing, "write `where` as a function."),
    problem(
      "access/b.ts: late: from",
      '"from" is there, but undefined.',
      "give it a value or take it out. Two files that import each other can cause this.",
    ),
    problem("access/b.ts: none", "This attribute is no plain object.", "write `{ from, where }`."),
    problem("access/b.ts: more: to", '"to" means nothing here.', "write only from, where."),
    problem(
      ["access/b.ts: same: name", "access/c.ts: same: name"],
      '2 attributes are called "same".',
      "give each attribute a name of its own.",
    ),
  ]);
});

test("RFC 22 rule 13: an attribute stands only in `in` and `notIn`, for `id` or a relation to its collection", () => {
  const seats = attribute("seats", "seat", ({ record, principal }: Given) => record.member.eq(principal.member));
  const people = attribute("people", "core.member", ({ record, principal }: Given) => record.id.eq(principal.member));
  const theirs = attribute("theirs", "csat.team", ({ record }: Given) => record.name.eq("a"));
  const cases: [where: unknown, place: string, name: string, right?: string][] = [
    [({ record, principal }: Given) => record.team.eq(principal.teams), "value", "teams"],
    [({ record, principal }: Given) => record.team.ne(principal.teams), "not.value", "teams"],
    [({ record, principal }: Given) => record.createdAt.lt(principal.teams), "value", "teams"],
    [({ record, principal }: Given) => record.title.in(principal.teams), "value", "teams"],
    [({ record, principal }: Given) => record.team.in(principal.seats), "value", "seats"],
    [({ record, principal }: Given) => record.id.in(principal.teams), "value", "teams"],
    [({ record, principal }: Given) => record.createdBy.in(principal.people), "value", "people"],
    [({ record, principal }: Given) => record.team.in(principal.theirs), "value", "theirs"],
    [({ record, principal }: Given) => record.createdBy.in(principal.teams), "value", "teams", "team.read"],
    [
      ({ record, principal }: Given) =>
        record.title.eq("a").or(related(record, "approver.ticket").none((one) => one.id.notIn(principal.teams))),
      "or[1].none.not.value",
      "teams",
    ],
  ];
  const all = { "a.ts teams": mine, "a.ts seats": seats, "a.ts people": people, "a.ts theirs": theirs };
  for (const [where, place, name, right] of cases) {
    assert.deepEqual(problemsOf(checkIn({ ...all, "b.ts agent": agent(where, right) })), [
      {
        code: "access.invalid_rule",
        message: `principal.${name} cannot stand here.`,
        where: [`access/b.ts: agent: grants[0].where.${place}`],
        fix: "use it only in `in` or `notIn`, for `id` or for a relation to the collection that the attribute is about.",
      },
    ]);
  }
  for (const name of ["taems", "constructor", "toString"]) {
    const where = ({ record, principal }: Given) => record.team.in(principal[name]);
    const [problem, ...more] = problemsOf(checkIn({ ...all, "b.ts agent": agent(where) }));
    assert.deepEqual([problem?.message, more], [`There is no principal.${name}.`, []]);
  }
});

test("RFC 22 rules 13 and 33: which tickets an attribute gives, and what is unknown gives none", () => {
  const nobody: Principal = { kind: "system", roles: ["agent"] };
  const cases: [where: unknown, forAna: string[], withoutMember: string[]][] = [
    [({ record, principal }: Given) => record.team.in(principal.teams), ["of Red"], []],
    [({ record, principal }: Given) => record.team.notIn(principal.teams), ["of Blue"], []],
    [
      ({ record, principal }: Given) => record.title.eq("of nobody").or(record.team.in(principal.teams)),
      ["of Red", "of nobody"],
      ["of nobody"],
    ],
    [
      ({ record, principal }: Given) => record.title.eq("of nobody").or(record.team.in(principal.teams)).not(),
      ["of Blue"],
      [],
    ],
    [
      ({ record, principal }: Given) => record.team.in(principal.teams).or(record.team.in(principal.blue)),
      ["of Red", "of Blue"],
      ["of Blue"],
    ],
    // Two attributes in one condition do not mix.
    [({ record, principal }: Given) => record.team.in(principal.teams).and(record.team.in(principal.blue)), [], []],
    [
      ({ record, principal }: Given) => record.team.in(principal.teams).and(record.team.notIn(principal.blue)),
      ["of Red"],
      [],
    ],
  ];
  for (const [where, forAna, withoutMember] of cases) {
    const access = accessIn({ "a.ts agent": agent(where), "b.ts blue": blue, "b.ts teams": mine });
    assert.deepEqual(readable(access, [ana("agent")], teams), forAna);
    assert.deepEqual(readable(access, [nobody], teams), withoutMember);
  }
});

test("RFC 22 rule 13: for `id` an attribute gives the records themselves, also behind a relation", () => {
  const own = accessIn({
    "a.ts teams": mine,
    "a.ts agent": agent(({ record, principal }: Given) => record.id.in(principal.teams), "team.read"),
  });
  // Whether the record itself is deleted is not asked here.
  assert.deepEqual(readable(own, [ana("agent")], teams, "team"), ["Red", "Closed"]);
  const others = accessIn({
    "a.ts teams": mine,
    "a.ts agent": agent(({ record, principal }: Given) => record.id.notIn(principal.teams), "team.read"),
  });
  assert.deepEqual(readable(others, [ana("agent")], teams, "team"), ["Blue"]);
  const behind = accessIn({
    "a.ts teams": mine,
    "a.ts agent": agent(({ record, principal }: Given) => record.team.id.in(principal.teams)),
  });
  assert.deepEqual(readable(behind, [ana("agent")], teams), ["of Red"]);
});

test("RFC 22 rule 13: an attribute of related records, for every one and for none", () => {
  const seats = attribute("seats", "seat", ({ record, principal }: Given) => record.member.eq(principal.member));
  const read = (where: unknown) =>
    readable(accessIn({ "a.ts seats": seats, "a.ts agent": agent(where, "team.read") }), [ana("agent")], teams, "team");
  const inTeam = (record: Given["record"]) => related(record, "seat.team");
  assert.deepEqual(
    read(({ record, principal }: Given) => inTeam(record).every((seat) => seat.id.in(principal.seats))),
    ["Red", "Closed"],
  );
  assert.deepEqual(
    read(({ record, principal }: Given) => inTeam(record).none((seat) => seat.id.in(principal.seats))),
    ["Blue"],
  );
});

test("RFC 22 rules 16 and 33: an attribute counts as one comparison, and 600 teams are no list of values", () => {
  const many = (count: number) =>
    agent(({ record, principal }: Given) =>
      record.team.in(principal.teams).or(...Array.from({ length: count - 1 }, () => record.title.eq("a"))),
    );
  assert.equal(checkIn({ "a.ts agent": many(100), "a.ts teams": mine }).ok, true);
  assert.equal(problemsOf(checkIn({ "a.ts agent": many(101), "a.ts teams": mine })).length, 1);
  const access = accessIn({
    "a.ts teams": mine,
    "a.ts agent": agent(({ record, principal }: Given) => record.team.in(principal.teams)),
  });
  const all = Array.from({ length: 600 }, (_, at) => `0197f0c2-0000-7000-8000-${String(at).padStart(12, "0")}`);
  const world: World = {
    team: all.map((id) => ({ id })),
    seat: all.map((team) => ({ id: `seat ${team}`, team, member: ids.ana })),
    ticket: [{ id: "t", title: "the last", team: all.at(-1) }],
  };
  assert.deepEqual(readable(access, [ana("agent")], world), ["the last"]);
  assert.doesNotMatch(JSON.stringify(access.ruleOf([ana("agent")], "ticket.read")), /0197f0c2-0000-7000-8000-0/);
});
