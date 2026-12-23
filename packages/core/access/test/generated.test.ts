// Random grants, members and records: `decide` answers as somebody does who goes through the grants one by one (RFC 22
// rules 28, 30 and 36). The answer here is worked out without anything from the code under test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Decision, decide, type Must, type Rule } from "@unpublished/access";
import { allow, type RuleRecord } from "@unpublished/contracts";
import { accessOf, ana, ben, ticket } from "./support/desk.ts";

const names = ["title", "billingNotes"] as const;
type Name = (typeof names)[number];
type Values = Readonly<Partial<Record<Name, string>>>;
interface Asked {
  readonly field: Name;
  readonly value: string;
}
interface Grant {
  readonly right: "ticket.read" | "ticket.update";
  readonly where: Asked | undefined;
  readonly check: Asked | undefined;
  readonly fields: readonly Name[];
}
interface Case {
  readonly roles: Readonly<Record<string, readonly Grant[]>>;
  readonly members: readonly (readonly string[])[];
  readonly before: Values;
  readonly after: Values;
  readonly changed: readonly Name[];
  /** What a restriction asks for. */
  readonly must: Asked | undefined;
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
  const asked = (): Asked => ({ field: pick(names), value: pick(["a", "b"]) });
  const values = (): Values => {
    const all = names.map((name) => [name, pick(["a", "a", "b", undefined])] as const);
    return Object.fromEntries(all.filter(([, value]) => value !== undefined));
  };
  const some = () => names.filter(() => pick([true, true, false]));
  const grant = (): Grant => {
    const right = pick(["ticket.read", "ticket.update", "ticket.update"] as const);
    const check = right === "ticket.update" && pick([true, false]) ? asked() : undefined;
    return { right, where: pick([true, true, false]) ? asked() : undefined, check, fields: some() };
  };
  const grants = () => Array.from({ length: pick([1, 2, 3, 4]) }, grant);
  const held = () => ["x", "y", "z"].filter(() => pick([true, true, false]));
  return {
    roles: { x: grants(), y: grants(), z: grants() },
    members: pick([true, true, false]) ? [held()] : [held(), held()],
    before: values(),
    after: values(),
    changed: some(),
    must: pick([true, false, false]) ? asked() : undefined,
  };
}

/** Rule 13 of RFC 21: an empty field is equal to nothing. */
const fits = (asked: Asked | undefined, record: Values) => asked === undefined || record[asked.field] === asked.value;

function expected({ roles, members, before, after, changed, must }: Case): Decision {
  const held = members.map((own) => own.flatMap((role) => roles[role] ?? []));
  const isRead = (grants: readonly Grant[]) =>
    grants.some(({ right, where }) => right === "ticket.read" && fits(where, before));
  if (!held.every(isRead)) {
    return { ok: false, code: "data.not_found" };
  }
  const useful = held.map((grants) =>
    grants.filter(
      ({ right, where, check }) => right === "ticket.update" && fits(where, before) && fits(check ?? where, after),
    ),
  );
  if (useful.some((grants) => grants.length === 0)) {
    return { ok: false, code: "access.denied" };
  }
  if (!fits(must, before) || !fits(must, after)) {
    return { ok: false, code: "access.restricted", message: "no" };
  }
  const isCovered = (name: Name) => useful.every((grants) => grants.some(({ fields }) => fields.includes(name)));
  const fields = changed.filter((name) => !isCovered(name)).map((name) => ({ owner: "app", id: `fld_${name}` }));
  return fields.length === 0 ? { ok: true } : { ok: false, code: "access.field_denied", fields };
}

function actual({ roles, members, before, after, changed, must }: Case): Decision {
  const written = (asked: Asked | undefined) =>
    asked && (({ record }: { record: RuleRecord }) => record[asked.field].eq(asked.value));
  const allowed = ({ right, where, check, fields }: Grant) =>
    allow(right, { ...(where && { where: written(where) }), ...(check && { check: written(check) }), fields } as never);
  const { ruleOf } = accessOf(
    Object.fromEntries(Object.entries(roles).map(([name, grants]) => [name, grants.map(allowed)])),
  );
  const principals = members.map((held, index) => (index === 0 ? ana : ben)(...held));
  const byHand: Must[] = must
    ? [
        {
          must: { field: { owner: "app", id: `fld_${must.field}` }, op: "eq", form: "text", value: must.value },
          message: "no",
        },
      ]
    : [];
  const rule: Rule = { ...ruleOf(principals, "ticket.update"), must: byHand };
  return decide({
    ...{ rule, reading: ruleOf(principals, "ticket.read"), record: ticket(before), after: ticket(after) },
    fields: changed.map((name) => ({ owner: "app", id: `fld_${name}` })),
  });
}

test("RFC 22 rules 28, 30 and 36: 600 random cases, each compared with an answer grant by grant", () => {
  const pick = pickFrom(20_261_223);
  const seen = new Map<string, number>();
  for (let index = 0; index < 600; index += 1) {
    const one = caseFrom(pick);
    const answer = expected(one);
    assert.deepEqual(actual(one), answer, `case ${index}: ${JSON.stringify(one)}`);
    const key = `${one.members.length} ${answer.ok ? "yes" : answer.code}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const answers = ["yes", "data.not_found", "access.denied", "access.restricted", "access.field_denied"];
  for (const key of answers.flatMap((answer) => [`1 ${answer}`, `2 ${answer}`])) {
    assert.ok((seen.get(key) ?? 0) >= 5, `${key} came up ${seen.get(key) ?? 0} times`);
  }
});
