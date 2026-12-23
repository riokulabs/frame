// Random rules that follow each other, each compared with an answer worked out here, side by side (RFC 22 rules 14, 28
// and 31). `undefined` stands for "nobody knows", which opens nothing, also not below `not` (RFC 21 rule 13).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, decide, type Principal } from "@unpublished/access";
import { holds } from "@unpublished/conditions";
import type { RuleCondition } from "@unpublished/contracts";
import { allow, defineRestriction, defineRole } from "@unpublished/contracts";
import { ids } from "./support/desk.ts";
import { accessIn, type Given, loaded, type Row, type World } from "./support/world.ts";

const levels = ["message", "ticket", "customer"] as const;
type Level = (typeof levels)[number];
type Asked =
  | { readonly title: string }
  | "is mine"
  | "is readable"
  | { readonly not: Asked }
  | { readonly either: readonly [Asked, Asked] };
interface App {
  readonly roles: Readonly<Record<string, readonly { readonly level: Level; readonly asked: Asked | undefined }[]>>;
  readonly must: readonly { readonly level: Level; readonly asked: Asked }[];
}
interface Side {
  readonly member: string | undefined;
  readonly roles: readonly string[];
}
type Known = boolean | undefined;
type Pick = <T>(items: readonly T[]) => T;

/** The same numbers for the same seed (xorshift32). */
function pickFrom(seed: number): Pick {
  let state = seed;
  return (items) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return items[Math.floor(((state >>> 0) / 2 ** 32) * items.length)] as (typeof items)[number];
  };
}

function askedFrom(pick: Pick, level: Level, depth = 0): Asked {
  const joined = depth < 3 ? (["not", "not", "either"] as const) : [];
  const kind = pick([...joined, "title", "mine", ...(level === "customer" ? [] : (["readable", "readable"] as const))]);
  const inside = () => askedFrom(pick, level, depth + 1);
  switch (kind) {
    case "not":
      return { not: inside() };
    case "either":
      return { either: [inside(), inside()] };
    case "title":
      return { title: pick(["a", "b"]) };
    default:
      return kind === "mine" ? "is mine" : "is readable";
  }
}

/**
 * The same without an `isReadable` that is turned around, which no restriction may have (RFC 22 rule 14). In a grant it
 * stays.
 */
function straight(asked: Asked, isTurned = false): Asked {
  if (asked === "is readable") {
    return isTurned ? { not: asked } : asked;
  }
  if (typeof asked !== "object" || "title" in asked) {
    return asked;
  }
  return "not" in asked
    ? { not: straight(asked.not, !isTurned) }
    : { either: [straight(asked.either[0], isTurned), straight(asked.either[1], isTurned)] };
}

function appFrom(pick: Pick): App {
  const grant = (level: Level) => ({
    level,
    asked: pick([true, true, true, false]) ? askedFrom(pick, level) : undefined,
  });
  const grants = () => levels.filter(() => pick([true, true, false])).map(grant);
  const must = levels.filter(() => pick([true, false, false, false]));
  return {
    roles: { x: grants(), y: grants(), z: grants() },
    must: must.map((level) => ({ level, asked: straight(askedFrom(pick, level)) })),
  };
}

const idOf = ({ id }: Row) => id;
const isGone = ({ gone }: Row) => gone !== undefined;
const relationOf = { message: "ticket", ticket: "customer", customer: undefined } as const;

const not = (known: Known): Known => (known === undefined ? undefined : !known);
const either = (all: readonly Known[]): Known =>
  all.includes(true) ? true : all.includes(undefined) ? undefined : false;
const every = (all: readonly Known[]): Known => not(either(all.map(not)));

/** Whether this side may read the record. */
function mayRead(app: App, side: Side, level: Level, row: Row, world: World): Known {
  const { title, lead } = row;
  const knows = (asked: Asked | undefined): Known => {
    if (asked === undefined) {
      return true;
    }
    if (asked === "is mine") {
      return lead === undefined || side.member === undefined ? undefined : lead === side.member;
    }
    if (asked === "is readable") {
      const next = relationOf[level];
      const found = next && world[next]?.find(({ id }) => id === row[next]);
      return !next || !found || isGone(found) ? undefined : mayRead(app, side, next, found, world);
    }
    if ("title" in asked) {
      return title === undefined ? undefined : title === asked.title;
    }
    return "not" in asked ? not(knows(asked.not)) : either(asked.either.map(knows));
  };
  const grants = side.roles.flatMap((role) => app.roles[role] ?? []).filter((one) => one.level === level);
  const musts = app.must.filter((one) => one.level === level);
  return every([either(grants.map(({ asked }) => knows(asked))), ...musts.map(({ asked }) => knows(asked))]);
}

function written(asked: Asked, level: Level, { record, principal }: Given): RuleCondition {
  if (asked === "is mine") {
    return record.lead.eq(principal.member);
  }
  if (asked === "is readable") {
    return record[relationOf[level] ?? ""].isReadable();
  }
  if ("title" in asked) {
    return record.title.eq(asked.title);
  }
  const inside = (one: Asked) => written(one, level, { record, principal });
  return "not" in asked ? inside(asked.not).not() : inside(asked.either[0]).or(inside(asked.either[1]));
}

function accessFrom({ roles, must }: App): Access {
  const asks = (asked: Asked, level: Level) => (given: Given) => written(asked, level, given);
  return accessIn({
    ...Object.fromEntries(
      Object.entries(roles).map(([name, grants]) => {
        const all = grants.map(({ level, asked }) =>
          allow(`${level}.read`, { ...(asked && { where: asks(asked, level) }) } as never),
        );
        return [`a.ts ${name}`, defineRole(name, { grants: all })];
      }),
    ),
    ...Object.fromEntries(
      must.map(({ level, asked }) => [
        `b.ts ${level}`,
        defineRestriction(`${level}.read`, { must: asks(asked, level) as never, message: "no" }),
      ]),
    ),
  });
}

const id = (number: number) => `0197f0c2-0000-7000-8000-${String(number).padStart(12, "0")}`;
function worldFrom(pick: Pick): World {
  const row = (at: number): Row => ({
    ...{ id: id(at), title: pick(["a", "a", "b", undefined]), lead: pick([ids.ana, ids.ana, ids.ben, undefined]) },
    gone: pick([undefined, undefined, undefined, undefined, "yes"]),
  });
  return {
    customer: [row(1), row(2)],
    ticket: [11, 12, 13].map((at) => ({ ...row(at), customer: pick([id(1), id(2), undefined]) })),
    message: [21, 22, 23, 24].map((at) => ({
      ...row(at),
      gone: undefined,
      name: id(at),
      title: pick(["a", "b"]),
      ticket: pick([id(11), id(12), id(13), undefined]),
    })),
  };
}

const heldFrom = (pick: Pick) => ["x", "y", "z"].filter(() => pick([true, true, false]));
const hasBelowNot = (asked: Asked | undefined, isBelow = false): boolean =>
  asked === "is readable"
    ? isBelow
    : typeof asked === "object" &&
      ("not" in asked
        ? hasBelowNot(asked.not, true)
        : "either" in asked && asked.either.some((one) => hasBelowNot(one, isBelow)));

const agentOf = ([own = [], ...chain]: readonly (readonly string[])[]): Principal =>
  chain.length === 0
    ? { kind: "member", member: ids.ana, roles: own }
    : { kind: "agent", chain: chain.map((roles) => ({ roles })), actsFor: { member: ids.ana, roles: own } };

test("RFC 22 rules 14, 28 and 31: 1,000 random cases with `isReadable`, also below `not`", () => {
  const pick = pickFrom(20_261_224);
  const seen = new Map<string, number>();
  const count = (kind: string, isThere: boolean) => isThere && seen.set(kind, (seen.get(kind) ?? 0) + 1);
  for (let index = 0; index < 1000; index += 5) {
    const app = appFrom(pick);
    const access = accessFrom(app);
    for (const world of Array.from({ length: 5 }, () => worldFrom(pick))) {
      const own = Array.from({ length: pick([1, 2, 3, 4, 4, 4, 4]) }, () => heldFrom(pick));
      const beside = pick(["nobody", "nobody", "Ben", "a system role"]);
      const roles = heldFrom(pick);
      const others: Principal[] =
        beside === "nobody"
          ? []
          : [beside === "Ben" ? { kind: "member", member: ids.ben, roles } : { kind: "system", roles }];
      const sides: Side[] = [
        ...own.map((held) => ({ member: ids.ana, roles: held })),
        ...(beside === "nobody" ? [] : [{ member: beside === "Ben" ? ids.ben : undefined, roles }]),
      ];
      const { message: rows = [], ticket: tickets = [] } = world;
      const answers = rows.map((row) => sides.map((side) => mayRead(app, side, "message", row, world)));
      const expected = rows.filter((_, at) => answers[at]?.every((one) => one === true)).map(({ id: name }) => name);
      const get = (list: readonly Principal[]) => idsOf(access, list, world, rows);
      assert.deepEqual(get([agentOf(own), ...others]), expected, JSON.stringify({ app, own, others, world }));
      // Without any answer worked out here: each agent gets nothing that the one before it does not get.
      for (let length = 1; length < own.length; length += 1) {
        const before = get([agentOf(own.slice(0, length))]);
        assert.ok(
          expected.every((one) => before.includes(one)),
          JSON.stringify({ app, own, world }),
        );
      }
      const conditions = [...Object.values(app.roles).flat(), ...app.must].filter(({ level }) => level === "message");
      const isBelow = conditions.some(({ asked }) => hasBelowNot(asked));
      for (const { ticket: link } of rows) {
        const ticket = tickets.find((one) => idOf(one) === link);
        const reads = ticket ? sides.map((side) => mayRead(app, side, "ticket", ticket, world)) : [];
        for (const at of [0, 1, 2, 3]) {
          const others = reads.filter((_, other) => other !== at && other < own.length);
          const differs = own.length === 4 && reads[at] === false && others.every((one) => one === true);
          count(`below \`not\`, only side ${at} may not read the ticket`, isBelow && differs);
        }
      }
      count("somebody gets something", expected.length > 0);
      count(`${beside} beside it, and something`, expected.length > 0);
      count("a restriction alone refuses", refusedByRestriction(app, sides, rows, world));
    }
  }
  const needed = [
    ...[0, 1, 2, 3].map((at) => `below \`not\`, only side ${at} may not read the ticket`),
    ...["nobody", "Ben", "a system role"].map((who) => `${who} beside it, and something`),
    ...["somebody gets something", "a restriction alone refuses"],
  ];
  assert.deepEqual(
    needed.filter((kind) => (seen.get(kind) ?? 0) < 5),
    [],
    JSON.stringify([...seen]),
  );
});

const refusedByRestriction = (app: App, sides: readonly Side[], rows: readonly Row[], world: World) =>
  rows.some((row) => {
    const isRead = (one: App) => sides.every((side) => mayRead(one, side, "message", row, world) === true);
    return !isRead(app) && isRead({ ...app, must: app.must.filter(({ level }) => level !== "message") });
  });

/** The IDs of the messages that somebody gets. The condition for a query says the same. */
function idsOf(access: Access, list: readonly Principal[], world: World, rows: readonly Row[]) {
  const rule = access.ruleOf(list, "message.read");
  return rows.flatMap((row) => {
    const record = loaded(world, row, rule.params);
    const { ok } = decide({ rule, reading: "new record", record, after: "no change", fields: [] });
    assert.equal(holds(rule.where, record, rule.params), ok);
    return ok ? [idOf(row)] : [];
  });
}
