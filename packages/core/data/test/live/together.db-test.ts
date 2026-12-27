// Many listeners asked about at once: each hears what they hear alone, whoever stands beside them.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Access, makeAccess, type Principal } from "@unpublished/access";
import {
  allow,
  defineAttribute,
  defineRestriction,
  defineRole,
  lte,
  now as rightNow,
  startOf,
} from "@unpublished/contracts";
import { DatabaseError, type SavedChange, type Session } from "@unpublished/database";
import { heardApart, heardBy, heardByEach, type Listener } from "../../src/live/live.ts";
import { outOfReach } from "../../src/save/reach.ts";
import type { NamedRecord } from "../../src/save/save.ts";
import { acme, desk, idOf, model } from "../find/support/desk.ts";
import { engine } from "../support/database.ts";

const now = "2026-12-23T10:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: the fields are those of the desk.
type Rule = { readonly record: any; readonly principal: any };
const reads = (name: string, fields: readonly string[], where?: (given: Rule) => unknown) =>
  allow(`${name}.read`, { fields, ...(where && { where }) } as never);
const fields = ["title", "team", "customer"];
const customers = reads("customer", ["name"]);
/** Each names the member in another place, but for the first three. */
const roles = {
  all: [reads("ticket", [...fields, "secret"]), customers],
  red: [reads("ticket", fields, ({ record }) => record.team.eq("red")), reads("ticket", ["title"]), customers],
  port: [reads("ticket", fields, ({ record }) => record.customer.name.eq("Port")), reads("customer", ["name"])],
  own: [reads("ticket", fields, ({ record, principal }) => record.createdBy.eq(principal.member)), customers],
  others: [reads("ticket", fields, ({ record, principal }) => record.createdBy.eq(principal.member).not()), customers],
  kept: [reads("ticket", fields, ({ record, principal }) => record.customer.keeper.eq(principal.member)), customers],
  keeping: [reads("ticket", fields, ({ record, principal }) => record.customer.in(principal.kept)), customers],
  shown: [
    reads("ticket", fields, ({ record }) => record.customer.isReadable()),
    reads("customer", ["name"], ({ record, principal }) => record.keeper.eq(principal.member)),
  ],
  keeper: [reads("customer", ["name"], ({ record, principal }) => record.keeper.eq(principal.member))],
  // The rule for the ticket does not name the member, but that for the customer does, which `where` goes through.
  through: [
    reads("ticket", fields),
    reads("customer", ["name"], ({ record, principal }) => record.keeper.eq(principal.member)),
  ],
};
type Name = keyof typeof roles;

function accessWith(more: readonly unknown[] = []): Access {
  const kept = defineAttribute("kept", {
    from: "customer",
    where: (({ record, principal }: Rule) => record.keeper.eq(principal.member)) as never,
  });
  const own = [...Object.entries(roles).map(([name, grants]) => defineRole(name, { grants })), kept, ...more];
  const outcome = makeAccess({
    ...{ model, catalog: [], plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: own.map((value, index) => ({
      file: `access/a${index}.ts`,
      name: index === own.indexOf(kept) ? "kept" : "a",
      value,
    })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}

const people = [1, 2, 3].map((number) => idOf(800 + number));
const member = (who: number, ...names: string[]): Principal => ({
  ...{ kind: "member", member: people[who] ?? "", roles: names },
});
const agent = (actsFor: unknown, ...chain: (readonly string[])[]) =>
  ({ kind: "agent", chain: chain.map((one) => ({ roles: one })), actsFor }) as unknown as Principal;
const changeOf = (record: number, names: readonly string[]): SavedChange => ({
  ...{ workspaceId: acme, collection: "app.col_ticket", record: idOf(record), version: 1, kind: "update" },
  ...{ fields: names.map((name) => `app.fld_${name}`), commit: idOf(900), savedAt: 0 },
});

/** The same each time: a multiplication that goes through all numbers in an order that looks random. */
function randomFrom(seed: number) {
  let last = seed;
  return (below: number) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
}

const shown = (answer: { readonly heard: readonly { readonly id: string }[] } | { readonly error: unknown }) =>
  "heard" in answer
    ? answer.heard.map(({ id }) => id).toSorted()
    : ((answer.error as { readonly code?: string }).code ?? (answer.error as Error).name);

/** 100 tickets and 12 customers of three people. */
async function listening(t: TestContext, access = accessWith()) {
  const { database, tables, saveIn } = await desk(t, {}, { foreignKeys: false });
  const next = randomFrom(11);
  const numbers = (count: number, from: number) => Array.from({ length: count }, (_, index) => from + index);
  await saveIn(
    acme,
    numbers(12, 700).map((one) => [one, { name: ["Port", "Bridge"][next(2)], keeper_id: people[next(3)] }] as const),
    "customer",
  );
  await saveIn(
    acme,
    numbers(100, 1).map((one) => {
      const team = ["red", "blue"][next(2)];
      const [customer, by] = [idOf(700 + next(12)), people[next(3)]];
      return [one, { title: `t${next(4)}`, team, customer_id: customer, created_by: by }] as const;
    }),
  );
  const place = { model, tables, access, now };
  const counted = <T>(run: (session: Session) => Promise<T>, company = acme) =>
    database.read(company, async (session) => {
      let statements = 0;
      const counting = (whole: Session): Session => ({
        ...whole,
        within: (ms) => counting(whole.within(ms)),
        rows(...asked) {
          statements += 1;
          return whole.rows(...asked);
        },
      });
      return { found: await run(counting(session)), statements };
    });
  return {
    ...{ next, database, place },
    /** And how many statements it took. So does the next one. */
    async together(listeners: readonly Listener[], company = acme) {
      const { found, statements } = await counted((session) => heardByEach(session, place, listeners), company);
      return { answers: found.map(shown), statements };
    },
    async missing(named: readonly NamedRecord[]) {
      const { found, statements } = await counted((session) => outOfReach(session, place, named));
      return { missing: found, statements };
    },
    alone: ({ changes, ...listener }: Listener) =>
      database
        .read(acme, (session) => heardBy(session, { ...place, ...listener }, changes))
        .then(
          (heard) => shown({ heard }),
          (error: unknown) => shown({ error }),
        ),
  };
}

test(`${engine}: (S) 120 random listeners hear together exactly what each hears alone`, async (t) => {
  const { next, together, alone } = await listening(t);
  const names = Object.keys(roles) as Name[];
  const some = () => names.filter(() => next(5) === 0).slice(0, 2);
  const person = () => ({ member: people[next(3)], roles: [names[next(names.length)] ?? "", ...some()] });
  const kinds: readonly (() => readonly Principal[])[] = [
    () => [{ kind: "member", ...person() } as Principal],
    () => [{ kind: "member", ...person() } as Principal],
    () => [agent(person(), [names[next(names.length)] ?? "", ...some()])],
    () => [{ kind: "system", roles: [names[next(names.length)] ?? ""] }],
    () => [{ kind: "member", ...person() } as Principal, { kind: "system", roles: ["all"] }],
    // Somebody who may do nothing: an agent without a person, one with no chain, and a token that was stopped.
    () => [[agent({ roles: ["all"] }, ["all"])], [agent(person())], []][next(3)] ?? [],
  ];
  const filters = [
    ...[undefined, undefined, { title: "t1" }, { title: "t2" }, { createdAt: lte(startOf("day")) }],
    { relation: "customer", some: { field: "name", op: "eq", value: "Port" } },
    ...[{ secret: "x" }, { title: undefined }, { nothing: "x" }],
  ];
  const every = Array.from({ length: 100 }, (_, index) =>
    changeOf(
      index + 1,
      ["title", "team", "secret"].filter(() => next(2) === 0),
    ),
  );
  const changes = [every, every, every.slice(0, 50), []];
  const listeners = Array.from({ length: 120 }, (): Listener => {
    const where = filters[next(filters.length)];
    return {
      ...{ from: "ticket", bearers: (kinds[next(kinds.length)] ?? (() => []))() },
      ...{ changes: changes[next(changes.length)] ?? [], ...(where && { where }) },
    };
  });
  const expected: unknown[] = [];
  for (const one of listeners) {
    expected.push(await alone(one));
  }
  const { answers, statements } = await together(listeners);
  assert.deepEqual(answers, expected);
  // Otherwise this would show nothing: many hear something, each kind of refusal is there, and questions were shared.
  const codes = new Set(expected.filter((one) => typeof one === "string"));
  assert.deepEqual([...codes].toSorted(), ["TypeError", "access.denied", "access.field_not_readable", "input.invalid"]);
  assert.ok(expected.filter((one) => Array.isArray(one) && one.length > 0).length > 25);
  assert.ok(statements < 100, String(statements));
});

test(`${engine}: (S) nobody shares with somebody who asks another thing or has other rights`, async (t) => {
  const { together, alone } = await listening(t);
  const changes = Array.from({ length: 100 }, (_, index) => changeOf(index + 1, ["title", "secret"]));
  const all = { from: "ticket", bearers: [member(0, "all")], changes };
  const ofCustomer = { ...changeOf(700, ["name"]), collection: "app.col_customer" };
  const ofBoth = [...changes, ofCustomer];
  const pairs: Readonly<Record<string, readonly [Listener, Listener]>> = {
    "another value": [
      { ...all, where: { title: "t1" } },
      { ...all, where: { title: "t2" } },
    ],
    // In JSON, both of these moments are an empty object.
    "another moment": [
      { ...all, where: { createdAt: lte(startOf("day")) } },
      { ...all, where: { createdAt: lte(rightNow()) } },
    ],
    "another collection": [
      { ...all, changes: ofBoth },
      { ...all, changes: ofBoth, from: "customer" },
    ],
    "other records": [all, { ...all, changes: changes.slice(0, 5) }],
    "other fields of the same records": [
      { ...all, bearers: [member(0, "red")] },
      { ...all, bearers: [member(1, "red")], changes: changes.map((one) => ({ ...one, fields: ["app.fld_secret"] })) },
    ],
    "an agent and its person": [all, { ...all, bearers: [agent({ member: people[0], roles: ["all"] }, ["port"])] }],
    "a broken agent beside a sound one": [
      { ...all, bearers: [agent({ member: people[0], roles: ["all"] }, ["all"])] },
      { ...all, bearers: [agent({ roles: ["all"] }, ["all"])] },
    ],
    "a stopped token": [all, { ...all, bearers: [] }],
    "a name that only a system role may have": [
      { ...all, bearers: [{ kind: "system", roles: ["all"] }] },
      { ...all, bearers: [member(0, "all.system")] },
    ],
  };
  for (const [what, pair] of Object.entries(pairs)) {
    const apart = [await alone(pair[0]), await alone(pair[1])];
    assert.notDeepEqual(apart[0], apart[1], what);
    assert.deepEqual((await together(pair)).answers, apart, what);
  }
  // Another company, with the same roles and the same filter: its session finds none of these records.
  assert.deepEqual((await together([all, { ...all, bearers: [member(1, "all")] }], idOf(5))).answers, [[], []]);
});

test(`${engine}: (S) if a rule wrongly says that it does not name the member, nobody hears too much`, async (t) => {
  const sound = accessWith();
  const access: Access = { ...sound, ruleOf: (...asked) => ({ ...sound.ruleOf(...asked), namesMember: false }) };
  const { together, alone } = await listening(t, access);
  const changes = Array.from({ length: 100 }, (_, index) => changeOf(index + 1, ["title"]));
  for (const role of ["own", "others", "kept", "keeping", "shown"] satisfies Name[]) {
    const listeners = [0, 1, 2].map((who): Listener => ({ from: "ticket", bearers: [member(who, role)], changes }));
    assert.ok((await alone(listeners[0] as Listener)).length > 0, role);
    assert.deepEqual((await together(listeners)).answers, [[], [], []], role);
  }
});

test(`${engine}: 1,000 listeners with five roles take a statement for each role, and one for each whose rule names them`, async (t) => {
  const restriction = defineRestriction("ticket.read", {
    must: (({ record }: Rule) => record.team.in(["red", "blue"])) as never,
    message: "no",
  });
  const { together } = await listening(t, accessWith([restriction]));
  const names: readonly Name[] = ["all", "red", "port", "shown", "own"];
  const listenersOf = (some: readonly Name[]) =>
    Array.from({ length: 1000 }, (_, index): Listener => {
      const bearers: Principal[] = [
        { kind: "member", member: idOf(2000 + index), roles: [some[index % some.length] ?? ""] },
      ];
      return { from: "ticket", bearers, where: { title: "t1" }, changes: [changeOf(1, ["title"])] };
    });
  assert.equal((await together(listenersOf(names.slice(0, 3)))).statements, 3);
  // One more for each role that is found to name them.
  assert.equal((await together(listenersOf(names))).statements, 3 + 2 * 201);
});

test(`${engine}: (S) which of the named records is gone is the same for many at once as for each alone`, async (t) => {
  const { missing } = await listening(t);
  const everybody = [
    ...["all", "keeper", "keeper", "none"].flatMap((role) => [0, 1, 2].map((who) => [member(who, role)])),
    ...[[agent({ member: people[0], roles: ["all"] }, ["keeper"])], [agent({ roles: ["all"] }, ["all"])], []],
  ];
  const named = everybody.flatMap((readers) =>
    [700, 701, 702, 703, 799].map((number) => ({ collection: "customer", id: idOf(number), readers })),
  );
  const expected: number[] = [];
  for (const [index, one] of named.entries()) {
    expected.push(...((await missing([one])).missing.length > 0 ? [index] : []));
  }
  const together = await missing(named);
  assert.deepEqual(together.missing, expected);
  // Some are there and some are not, and one statement stands for all who only read by their role.
  assert.ok(expected.length > 20 && expected.length < named.length - 15, String(expected.length));
  const many = Array.from({ length: 200 }, (_, index) => ({
    ...{ collection: "customer", id: idOf(700 + (index % 12)) },
    readers: [{ kind: "member", member: idOf(2000 + index), roles: ["all"] }] satisfies Principal[],
  }));
  assert.deepEqual(await missing(many), { missing: [], statements: 1 });
});

test(`${engine}: one question that takes too long is refused alone, and all others hear`, async (t) => {
  const { database, place, alone } = await listening(t);
  const changes = Array.from({ length: 100 }, (_, index) => changeOf(index + 1, ["title"]));
  const asking = (who: number, title: string, role: Name = "all"): Listener => ({
    ...{ from: "ticket", bearers: [member(who, role)], where: { title }, changes },
  });
  const listeners = [asking(0, "t1"), asking(1, "t3"), asking(1, "t1"), asking(2, "t2", "own"), asking(2, "t3")];
  let transactions = 0;
  /** The question for this title never ends in time. */
  const slowed = (whole: Session): Session => ({
    ...whole,
    within: (ms) => slowed(whole.within(ms)),
    async rows(query, shape) {
      if (query.compile().parameters.includes("t3")) {
        throw new DatabaseError("database.too_slow", "Too slow.");
      }
      return whole.rows(query, shape);
    },
  });
  const answers = await heardApart(
    (run) => {
      transactions += 1;
      return database.read(acme, (session) => run(slowed(session)));
    },
    place,
    listeners,
  );
  const slow = "data.query_too_slow";
  const [first, , third, fourth] = await Promise.all(listeners.map(alone));
  assert.ok(first !== undefined && first.length > 0);
  assert.deepEqual(answers.map(shown), [first, slow, third, fourth, slow]);
  assert.equal(transactions, 1 + 3);
  const away = () => Promise.reject(new DatabaseError("database.unavailable", "Away."));
  await assert.rejects(heardApart(away, place, listeners), { code: "database.unavailable" });
});
