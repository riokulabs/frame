// A process of its own that books, moves, cancels, deletes and restores, several at once. At its end it says how its own
// bookings have to stand by what it has heard, and how often it heard what.
import { setTimeout as pause } from "node:timers/promises";
import { type DatabaseOptions, keyOf, openDatabase, tablesOf } from "@unpublished/database";
import { idOf } from "../../save/support/desk.ts";
import { deskOn, hours, model, refusalOf, type Time } from "./bookings.ts";

const { password, seed, tents, free, pools, events, count, begin, ...rest } = JSON.parse(
  process.env.TEST_OPTIONS ?? "",
);
const lanes = 6;
const options: DatabaseOptions = { ...rest, max: lanes, password: { reveal: () => password } };
const built = tablesOf(options.engine, model);
if (!built.ok) {
  throw new Error("The model has no tables.");
}
const { tables } = built;
const database = await openDatabase({ ...options, keyOf: keyOf(tables) });

export interface Kept {
  readonly tent: string;
  readonly period: Time;
  readonly is: "open" | "off" | "deleted";
}
const kept: Record<string, Kept> = {};
const heard: Record<string, number> = {};
/** Which seat of which event each place is, however it was written. */
const seated: Record<string, { readonly event: string; readonly seat: string }> = {};
/** How many chairs each loan has, and of which pool. */
/** Which seat of which event each place is, however it was written. */
const seated: Record<string, { readonly event: string; readonly seat: string }> = {};
const lent: Record<string, { readonly pool: string; readonly chairs: number }> = {};

/** The same seed gives the same numbers. */
function numbersFrom(first: number): (below: number) => number {
  let last = first;
  return (below) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
}

/** One after another. Each lane has bookings of its own, so it knows how each of them stands. */
async function work(lane: number): Promise<void> {
  const next = numbersFrom(seed * 100 + lane + 1);
  const desk = deskOn({ database, tables, from: seed * 100_000 + lane * 10_000 });
  const own: string[] = [];
  let made = 0;
  const newId = () => idOf(seed * 10_000_000 + lane * 100_000 + made++);
  const time = (): Time => {
    const from = next(30);
    return hours(from, from + 1 + next(4));
  };
  const tent = (): string => tents[next(tents.length)];
  /** Remembers what was asked for only if the answer is yes. */
  const ask = async (what: Promise<unknown>, after: Readonly<Record<string, Kept>>) => {
    const answer = await refusalOf(what);
    const word = typeof answer === "string" ? answer : "taken";
    heard[word] = (heard[word] ?? 0) + 1;
    if (word === "saved") {
      Object.assign(kept, after);
      own.push(...Object.keys(after).filter((id) => !own.includes(id)));
    }
  };
  const bookNew = (period: Time) => {
    const id = newId();
    const other = tent();
    return ask(desk.book(id, other, period), { [id]: { tent: other, period, is: "open" } });
  };
  /** Two tents with one action, in any order. */
  const bookTwo = (period: Time) => {
    const pair = [0, 1].map(() => ({ id: newId(), tent: tent() }));
    const both = desk.sort(async ({ data }) => {
      for (const one of pair) {
        await data("booking").create({ ...one, period });
      }
    });
    return ask(both, Object.fromEntries(pair.map((one) => [one.id, { tent: one.tent, period, is: "open" }])));
  };
  const bringBack = (id: string, now: Kept) =>
    ask(now.is === "off" ? desk.move(id, "reopen") : desk.restore("booking", id), { [id]: { ...now, is: "open" } });
  const changeOpen = (id: string, now: Kept, period: Time) => {
    const [what, other] = [next(5), tent()];
    if (what === 0) {
      return ask(desk.move(id, "cancel"), { [id]: { ...now, is: "off" } });
    }
    return what === 1
      ? ask(desk.remove("booking", id), { [id]: { ...now, is: "deleted" } })
      : ask(desk.change(id, { tent: other, period }), { [id]: { tent: other, period, is: "open" } });
  };
  /** All lanes of both processes ask for one free tent at the same moment, each in one of three ways. */
  const askTogether = async (other: string, at: number) => {
    const [id, period] = [newId(), hours(0, 2)];
    const wanted = { [id]: { tent: other, period, is: "open" } } as const;
    const way = lane % 3;
    if (way > 0) {
      const own = hours(10 + (seed * lanes + lane) * 3, 11 + (seed * lanes + lane) * 3);
      await ask(desk.book(id, other, own), { [id]: { tent: other, period: own, is: "open" } });
    }
    if (way === 2) {
      await ask(desk.move(id, "cancel"), {});
      await ask(desk.change(id, { period }), { [id]: { tent: other, period, is: "off" } });
    }
    await pause(at - Date.now());
    const work = [() => desk.book(id, other, period), () => desk.change(id, { period }), () => desk.move(id, "reopen")][
      way
    ];
    await ask(work?.() ?? Promise.resolve(), wanted);
  };
  /** First for tents, then for chairs and then for seats. */
  const askInRounds = async () => {
    for (const [round, other] of free.entries()) {
      await askTogether(other, begin + round * 150);
    }
    for (const [round, pool] of pools.entries()) {
      const [id, chairs] = [newId(), 1 + next(3)];
      await pause(begin + (free.length + round) * 150 - Date.now());
      if ((await refusalOf(desk.lend(id, pool, chairs, hours(0, 2)))) === "saved") {
        lent[id] = { pool, chairs };
      }
    }
    for (const [round, event] of events.entries()) {
      const [id, seat] = [newId(), ["a1", "b2", "c3"][next(3)] ?? ""];
      const spelling = [seat, seat.toUpperCase(), seat.replace("a", "\u00e1").replace("b", "B\u0301")][next(3)] ?? "";
      await pause(begin + (free.length + pools.length + round) * 150 - Date.now());
      if ((await refusalOf(desk.make("place", { id, event, seat: spelling }))) === "saved") {
        seated[id] = { event, seat };
      }
    }
  };
  await askInRounds();
  for (let turn = 0; turn < count; turn += 1) {
    const id = own[next(Math.max(own.length, 1))] ?? "";
    const now = kept[id];
    const what = next(8);
    if (now === undefined || what < 2) {
      await bookNew(time());
    } else if (what === 2) {
      await bookTwo(time());
    } else {
      await (now.is === "open" ? changeOpen(id, now, time()) : bringBack(id, now));
    }
  }
}

await Promise.all(Array.from({ length: lanes }, (_, lane) => work(lane)));
await database.close();
process.stdout.write(JSON.stringify({ kept, heard, lent, seated }));
