// A record that an action makes and changes takes what it has at the end, and nobody reads it back for that.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@unpublished/database";
import { takeAnew } from "../../src/give-out/give-out.ts";
import { raise } from "../../src/give-out/taken-rows.ts";
import type { PartAccess } from "../../src/save/save.ts";
import { acme, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { bookings, changeIn, deskOn, hours, model, refusalOf } from "./support/bookings.ts";

const [red, blue] = [1, 2].map(idOf) as [string, string];
const [one, two, three] = [11, 12, 13].map(idOf) as [string, string, string];
const both = ["tent", "period"];
const eight = hours(8, 10);
const tents = [red, blue].map((id) => ({ collection: "tent", id }));
/** With the hour for cleaning. */
const row = (id: string, tent: string, from: number, to: number) => [
  ...[id, "app.tak_tent", tent, hours(from).start, hours(to + 1).start],
];

/** Notes what each transaction sends, and holds it before its end if the test says so. */
function watched(database: Database, sent: string[], beforeEnd: () => Promise<void> = async () => {}): Database {
  const noted = <Q extends { compile(): { readonly sql: string } }>(query: Q): Q => {
    sent.push(query.compile().sql.replaceAll(/["`]/gu, ""));
    return query;
  };
  return {
    ...database,
    transaction: (workspace, work, options) =>
      database.transaction(
        workspace,
        async (session) => {
          const answer = await work({
            ...session,
            run: (query) => session.run(noted(query)),
            rows: (query, shape) => session.rows(noted(query), shape),
            lock: (table, ids, version) => {
              sent.push(`lock ${table} ${ids.join(" ")}`);
              return session.lock(table, ids, version);
            },
          });
          await beforeEnd();
          return answer;
        },
        options,
      ),
  };
}

interface Given {
  readonly a: string;
  readonly b: string;
  readonly red: string;
  readonly blue: string;
  readonly event: string;
}
type Case = readonly [string, (part: PartAccess, given: Given) => Promise<unknown>, (given: Given) => unknown[]];
const book = ({ data }: PartAccess, id: string, tent: string, period = eight) =>
  data("booking").create({ id, tent, period });
const cases: readonly Case[] = [
  ["as it was made", (part, { a, red }) => book(part, a, red), ({ a, red }) => [row(a, red, 8, 10)]],
  [
    "a time in another spelling",
    (part, { a, red }) => book(part, a, red, { start: "2027-01-10T08:00:00Z", end: "2027-01-10T10:00:00.0Z" }),
    ({ a, red }) => [row(a, red, 8, 10)],
  ],
  [
    "another tent, and then another time",
    async (part, { a, red, blue }) => {
      await book(part, a, red);
      await changeIn(part, a, { tent: blue });
      await changeIn(part, a, { period: hours(12, 14) });
    },
    ({ a, blue }) => [row(a, blue, 12, 14)],
  ],
  [
    "two that are changed in turns",
    async (part, { a, b, red, blue }) => {
      await book(part, a, red);
      await book(part, b, blue);
      await changeIn(part, a, { tent: blue });
      await changeIn(part, b, { tent: red });
    },
    ({ a, b, red, blue }) => [row(a, blue, 8, 10), row(b, red, 8, 10)],
  ],
  [
    "no tent in the end",
    async (part, { a, red }) => {
      await book(part, a, red);
      await changeIn(part, a, { tent: null });
    },
    () => [],
  ],
  [
    "its tent is deleted",
    async (part, { a, red }) => {
      await book(part, a, red);
      await part.data("tent").delete(red);
    },
    () => [],
  ],
  [
    "deleted itself",
    async (part, { a, red }) => {
      await book(part, a, red);
      await part.data("booking").delete(a);
    },
    () => [],
  ],
  [
    "a seat that is folded",
    ({ data }, { a, event }) => data("place").create({ id: a, event, seat: "\u00c112" }),
    ({ a, event }) => [[a, "app.tak_place", event, null, null]],
  ],
];

test(`${engine}: (S) a new record takes what it has at the end of its action, and the row says so`, async (t) => {
  const { add, sort, takenIn, others: database, tables } = await bookings(t);
  for (const [index, [name, work, expected]] of cases.entries()) {
    const [a, b, red, blue, event] = [1, 2, 3, 4, 5].map((place) => idOf(100 + index * 10 + place)) as [
      ...[string, string, string, string, string],
    ];
    const given = { a, b, red, blue, event };
    await add(acme, [...[red, blue].map((id) => ({ collection: "tent", id })), { collection: "event", id: event }]);
    await sort((part) => work(part, given));
    const own = async () => (await takenIn()).filter(([record]) => record === a || record === b);
    assert.deepEqual(await own(), expected(given), name);
    // The same as read from the record itself.
    for (const [collection, entry] of [
      ["col_booking", "tak_tent"],
      ["col_place", "tak_place"],
    ] as const) {
      const task = { workspaceId: acme, collection: { owner: "app", id: collection }, entry, ids: [a, b] };
      await takeAnew({ database, model, tables }, task);
    }
    assert.deepEqual(await own(), expected(given), name);
  }
});

test(`${engine}: a new booking is not read back, and only several tents are locked before they are raised`, async (t) => {
  const { add, others, tables } = await bookings(t);
  await add(acme, tents);
  const sent: string[] = [];
  const desk = deskOn({ database: watched(others, sent), tables, from: 600_000 });
  /** What is read of bookings, and done with tents, in short. */
  const heard = () =>
    sent
      .splice(0)
      .filter((text) => /^lock|^select .* from booking|^update sys_record|sys_taken/u.test(text))
      .map((text) => text.replace(/ (?:\(|set |where ).*/u, "").replace(/^select .* from/u, "select from"));
  const given = ["update sys_record", "select from sys_taken", "insert into sys_taken"];
  await desk.book(one, red, eight);
  assert.deepEqual(heard(), given);
  await desk.sort(async (part) => {
    await book(part, two, blue);
    await book(part, three, red, hours(12, 14));
  });
  assert.deepEqual(heard(), [`lock sys_record ${red} ${blue}`, ...given]);
});

test(`${engine}: (S) nobody gets a tent that is deleted at the same moment`, async (t) => {
  const { add, others, database, tables, takenIn } = await bookings(t);
  await add(acme, tents);
  const [written, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const held = watched(database, [], async () => {
    written.resolve();
    await mayEnd.promise;
  });
  const [slow, desk] = [held, others].map((one, index) =>
    deskOn({ database: one, tables, from: 600_000 + index * 100_000 }),
  ) as [ReturnType<typeof deskOn>, ReturnType<typeof deskOn>];
  // One tent is deleted while somebody books it, and the other is booked while somebody deletes it.
  const first = slow.sort(async (part) => {
    await part.data("tent").delete(red);
    await book(part, one, blue);
  });
  await written.promise;
  const booking = refusalOf(desk.book(two, red, eight));
  const deleting = refusalOf(desk.remove("tent", blue));
  mayEnd.resolve();
  await first;
  assert.deepEqual([await booking, await deleting], ["data.not_found", "saved"]);
  assert.deepEqual(await takenIn(), []);
  // Whoever comes for something that has gone altogether does not have it, alone and beside another one.
  for (const gone of [[idOf(99)], [blue, idOf(99)]]) {
    await assert.rejects(
      others.transaction(acme, (session) => raise(session, gone)),
      { code: "data.not_found" },
    );
  }
});

test(`${engine}: (S) while one tent is waited for, another one in the same small table is free`, async (t) => {
  const { add, others, database, tables } = await bookings(t);
  await add(acme, tents);
  const [written, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const held = watched(database, [], async () => {
    written.resolve();
    await mayEnd.promise;
  });
  const first = deskOn({ database: held, tables, from: 600_000 }).book(one, red, eight);
  await written.promise;
  const desk = deskOn({ database: others, tables, from: 700_000 });
  let isOver = false;
  const waiting = refusalOf(desk.book(two, red, eight)).finally(() => {
    isOver = true;
  });
  await desk.book(three, blue, eight);
  assert.equal(isOver, false);
  mayEnd.resolve();
  await first;
  assert.deepEqual(await waiting, { [two]: both });
});
