// Random roles and records: whoever gets only a role that somebody holds reads and changes nothing that the giver could
// not (RFC 38 rules 18 to 21). What may be read and changed is asked of `decide`, which knows nothing of holding.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, decide, type Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, type Ref, type RuleCondition } from "@unpublished/contracts";
import { ids } from "./support/desk.ts";
import { accessIn, app, type Given, loaded, type Row, type World } from "./support/world.ts";

const levels = ["message", "ticket", "customer"] as const;
type Level = (typeof levels)[number];
const relationOf = { message: "ticket", ticket: "customer", customer: undefined } as const;
type Asked =
  | "is mine"
  | "is readable"
  | { readonly title: string }
  | { readonly linked: string }
  | { readonly not: Asked }
  | { readonly either: readonly Asked[] }
  | { readonly both: readonly Asked[] };
interface Grant {
  readonly level: Level;
  /** Otherwise it is for reading. */
  readonly isUpdate: boolean;
  readonly where: Asked | undefined;
  readonly check: Asked | undefined;
  readonly fields: readonly string[];
}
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
  const joined = depth < 2 ? (["not", "either", "both"] as const) : [];
  const ofLink = level === "customer" ? [] : (["readable", "unreadable", "unreadable", "linked"] as const);
  const inside = () => askedFrom(pick, level, depth + 1);
  switch (pick([...joined, "title", "mine", ...ofLink])) {
    case "not":
      return { not: inside() };
    case "either":
      return { either: [inside(), inside()] };
    case "both":
      return { both: [inside(), inside()] };
    case "title":
      return { title: pick(["a", "b"]) };
    case "linked":
      return { linked: pick(["a", "b"]) };
    case "readable":
      return "is readable";
    case "unreadable":
      return { not: "is readable" };
    default:
      return "is mine";
  }
}

const namesIn = (level: Level) => ["title", "lead", ...(relationOf[level] === undefined ? [] : [relationOf[level]])];

function grantFrom(pick: Pick): Grant {
  const isUpdate = pick([true, false, false]);
  const level = isUpdate ? "message" : pick(levels);
  const maybe = () => (pick([true, false]) ? askedFrom(pick, level) : undefined);
  return {
    ...{ level, isUpdate, where: maybe(), check: isUpdate ? maybe() : undefined },
    fields: namesIn(level).filter(() => pick([true, true, true, false])),
  };
}

/** Who changes every message, and reads each level by one grant, often not every record of it. */
const changerFrom = (pick: Pick): readonly Grant[] => [
  { level: "message", isUpdate: true, where: undefined, check: undefined, fields: namesIn("message") },
  ...levels.map((level): Grant => {
    const where = pick([true, false]) ? askedFrom(pick, level) : undefined;
    return { level, isUpdate: false, where, check: undefined, fields: namesIn(level) };
  }),
];

/** Mostly a narrower one, so that it is often held, and at times a wider one, joined with "or". */
function givenFrom(pick: Pick, own: readonly Grant[]): Grant {
  const from = pick(own);
  if (pick([true, false, false, false])) {
    return grantFrom(pick);
  }
  const narrower = (asked: Asked | undefined) => {
    const more = askedFrom(pick, from.level);
    if (asked === undefined) {
      return pick([asked, more]);
    }
    const wider = { either: typeof asked === "object" && "both" in asked ? asked.both : [more, asked] };
    return pick([asked, { both: [more, asked] }, { both: [more, asked] }, wider]);
  };
  const check = from.isUpdate ? narrower(from.check ?? from.where) : undefined;
  return { ...from, where: narrower(from.where), check, fields: from.fields.filter(() => pick([true, true, false])) };
}

function written(asked: Asked, level: Level, given: Given): RuleCondition {
  const { record, principal } = given;
  const inside = (one: Asked) => written(one, level, given);
  if (asked === "is mine") {
    return record.lead.eq(principal.member);
  }
  const link = record[relationOf[level] ?? ""];
  if (asked === "is readable") {
    return link.isReadable();
  }
  if ("title" in asked) {
    return record.title.eq(asked.title);
  }
  if ("linked" in asked) {
    return link.title.eq(asked.linked);
  }
  if ("not" in asked) {
    return inside(asked.not).not();
  }
  const [first, second] = ("either" in asked ? asked.either : asked.both).map(inside);
  if (first === undefined || second === undefined) {
    throw new TypeError("Two are joined.");
  }
  return "either" in asked ? first.or(second) : first.and(second);
}

const asks = (asked: Asked, level: Level) => (given: Given) => written(asked, level, given);
const grantOf = ({ level, isUpdate, where, check, fields }: Grant) =>
  allow(`${level}.${isUpdate ? "update" : "read"}`, {
    fields,
    ...(where && { where: asks(where, level) }),
    ...(check && { check: asks(check, level) }),
  } as never);

/** A restriction with `isReadable()` turned around is refused, so the test has none with a `not`. */
const hasNot = (asked: Asked): boolean => JSON.stringify(asked).includes('"not"');

const id = (number: number) => `0197f0c2-0000-7000-8000-${String(number).padStart(12, "0")}`;
function worldFrom(pick: Pick): World {
  const row = (at: number): Row => ({
    ...{ id: id(at), title: pick(["a", "b", undefined]), lead: pick([ids.ana, ids.ana, ids.ben, undefined]) },
    gone: pick([undefined, undefined, undefined, undefined, "yes"]),
  });
  return {
    customer: [1, 2].map(row),
    ticket: [11, 12, 13].map((at) => ({ ...row(at), customer: pick([id(1), id(2), undefined]) })),
    message: [21, 22, 23, 24].map((at) => ({ ...row(at), ticket: pick([id(11), id(12), id(13), undefined]) })),
  };
}

/** Each field that somebody with these roles reads, and each that they may change from one message into another. */
function allowedTo(access: Access, roles: readonly string[], world: World): ReadonlySet<string> {
  const who: readonly Principal[] = [{ kind: "member", member: ids.ana, roles }];
  const allowed = new Set<string>();
  const note = (what: string, right: string, before: Row, after: Row | undefined, names: readonly string[]) => {
    const rule = access.ruleOf(who, right);
    const at = (row: Row) => loaded(world, row, rule.params);
    // Without a field too: then it is about the record itself.
    for (const fields of [[], ...names.map((name): Ref[] => [app(`fld_${name}`)])]) {
      const next = after === undefined ? "no change" : at(after);
      if (decide({ rule, reading: "new record", record: at(before), after: next, fields }).ok) {
        allowed.add(`${what} ${fields[0]?.id ?? "itself"}`);
      }
    }
  };
  for (const level of levels) {
    for (const row of world[level] ?? []) {
      note(`read ${row["id"]}`, `${level}.read`, row, undefined, namesIn(level));
    }
  }
  const messages = world["message"] ?? [];
  for (const before of messages) {
    for (const after of messages) {
      note(`change ${before["id"]} into ${after["id"]}`, "message.update", before, after, namesIn("message"));
    }
  }
  return allowed;
}

/** The same world, but one title or lead that is not in `known` has another value. Undefined if this one is known. */
function withHiddenChange(pick: Pick, world: World, known: ReadonlySet<string>): World | undefined {
  const level = pick(levels);
  const rows = world[level] ?? [];
  const row = pick(rows);
  const field = pick(["title", "lead"]);
  if (known.has(`read ${row["id"]} fld_${field}`)) {
    return undefined;
  }
  const values = field === "title" ? ["a", "b"] : [ids.ana, ids.ben];
  const other = { ...row, [field]: values.find((value) => value !== row[field]) };
  return { ...world, [level]: rows.map((one) => (one === row ? other : one)) };
}

/** The rules of an app may look at other records in 50 places at most, and a random app can have more. */
function accessOrNone(files: Parameters<typeof accessIn>[0]): Access | undefined {
  try {
    return accessIn(files);
  } catch (error) {
    if (error instanceof Error && error.message.includes("and 50 are allowed.")) {
      return undefined;
    }
    throw error;
  }
}

/** Those at the end once found what the first one did not. */
const seeds = [20_261_223, 77, 27_001, 37_001, 47_001];
const appsOfEach = 80;

test("RFC 38 rules 18 to 21: 400 random roles, and none that is held gives more than the giver has", () => {
  const seen = {
    held: 0,
    "held, and something allowed": 0,
    "held with a condition of its own": 0,
    "not held": 0,
    hidden: 0,
    "too large": 0,
  };
  let couldMore = 0;
  const picks = new Map(seeds.map((seed) => [seed, pickFrom(seed)] as const));
  for (const [seed, pick, index] of [...picks].flatMap(([seed, pick]) =>
    Array.from({ length: appsOfEach }, (_, at) => [seed, pick, at] as const),
  )) {
    // Every fourth giver can change what they cannot read.
    const isChanger = index % 4 === 0;
    const roles = isChanger
      ? [changerFrom(pick), []]
      : [0, 1].map(() => Array.from({ length: pick([1, 2, 3]) }, () => grantFrom(pick)));
    const from = isChanger ? roles.flat().slice(0, 1) : roles.flat();
    const given = Array.from({ length: pick([1, 1, 2]) }, () => givenFrom(pick, from));
    const level = pick(levels);
    const must = askedFrom(pick, level);
    const access = accessOrNone({
      ...Object.fromEntries(
        [...roles, given].map((grants, at) => {
          const name = ["one", "other", "given"][at] ?? "";
          return [`a.ts ${name}`, defineRole(name, { grants: grants.map(grantOf) })];
        }),
      ),
      ...(pick([true, false, false]) && !hasNot(must)
        ? { "b.ts must": defineRestriction(`${level}.read`, { must: asks(must, level) as never, message: "no" }) }
        : {}),
    });
    if (access === undefined) {
      seen["too large"] += 1;
      continue;
    }
    const giver = ["one", "other"];
    const isHeld = access.missingFor(giver, "given")?.length === 0;
    seen[isHeld ? "held" : "not held"] += 1;
    const world = worldFrom(pick);
    const [theirs, own] = [allowedTo(access, ["given"], world), allowedTo(access, giver, world)];
    const more = [...theirs].filter((one) => !own.has(one));
    if (isHeld) {
      assert.deepEqual(more, [], JSON.stringify({ seed, index, roles, given, must, level, world }));
      // What the role shows may not tell the value of a field that the giver cannot read (rule 20). With two grants for one
      // right, the other one can hide that the giver sees the difference too.
      const rights = roles.flat().map((one) => `${one.level} ${one.isUpdate}`);
      for (let time = 0; time < 6 && new Set(rights).size === rights.length; time += 1) {
        const next = withHiddenChange(pick, world, own);
        const nextOwn = next && allowedTo(access, giver, next);
        if (next !== undefined && nextOwn !== undefined && nextOwn.symmetricDifference(own).size === 0) {
          const told = JSON.stringify({ seed, index, roles, given, must, level, world, next });
          assert.deepEqual(allowedTo(access, ["given"], next), theirs, told);
          seen.hidden += 1;
        }
      }
      seen["held, and something allowed"] += theirs.size > 0 ? 1 : 0;
      seen["held with a condition of its own"] += given.some(({ where }) => where !== undefined) ? 1 : 0;
    }
    couldMore += !isHeld && more.length > 0 ? 1 : 0;
  }
  // Otherwise the test would show nothing.
  const { "too large": tooLarge, ...counts } = { ...seen, couldMore };
  assert.ok(
    tooLarge < 20 && Object.values(counts).every((count) => count >= 20),
    JSON.stringify({ ...seen, couldMore }),
  );
});
