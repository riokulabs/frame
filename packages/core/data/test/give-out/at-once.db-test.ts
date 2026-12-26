// Two processes of an app give out the same tents at once: first all ask for one free tent at the same moment, twenty times, and
// then each does what it likes with three of them. Afterwards, every pair of bookings is compared the slow way.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import type { Database } from "@unpublished/database";
import { takeAnew } from "../../src/give-out/give-out.ts";
import { acme, idOf } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";
import type { Kept } from "./support/booking-process.ts";
import { deskOn, model } from "./support/bookings.ts";

const hour = 3_600_000;
const { TEST_DATABASE } = process.env;

test(`${engine}: (S) two processes that book, move, cancel, delete and restore at once never give a tent to two`, {
  timeout: 55_000,
}, async (t) => {
  const { database, tables, options } = await databaseFor(t, model);
  const all = Array.from({ length: 23 }, (_, index) => idOf(index + 1));
  const [tents, free] = [all.slice(0, 3), all.slice(3)];
  const pools = Array.from({ length: 20 }, (_, index) => idOf(index + 51));
  const events = pools.map((_, index) => idOf(index + 81));
  const desk = deskOn({ database, tables, from: 100 });
  await desk.sort(async ({ data }) => {
    for (const id of all) {
      await data("tent").create({ id });
    }
    for (const id of events) {
      await data("event").create({ id });
    }
    for (const id of pools) {
      await data("pool").create({ id, size: 10, tables: 1 });
    }
  });
  const { password, keyOf: _, ...others } = options;
  // Both begin their rounds by this clock.
  const begin = Date.now() + 1_500;
  const run = async (seed: number) => {
    const TEST_OPTIONS = JSON.stringify({
      ...others,
      password: password?.reveal(),
      seed,
      tents,
      free,
      pools,
      events,
      begin,
      count: 60,
    });
    const program = join(import.meta.dirname, "support/booking-process.ts");
    const { stdout } = await promisify(execFile)(process.execPath, [program], {
      env: { TEST_OPTIONS, TEST_DATABASE },
      timeout: 40_000,
    });
    return JSON.parse(stdout) as {
      kept: Record<string, Kept>;
      heard: Record<string, number>;
      lent: Record<string, { pool: string; chairs: number }>;
      seated: Record<string, { event: string; seat: string }>;
    };
  };
  // Meanwhile all bookings are taken anew, over and over. What stands there follows from them, so it never finds anything to do.
  const running = Promise.all([run(1), run(2)]);
  let [rounds, changes, isOver] = [0, 0, false];
  const watched: Database = {
    ...database,
    transaction: (workspace, work, options) =>
      database.transaction(
        workspace,
        (session) => {
          const run: typeof session.run = (query) => {
            changes += 1;
            return session.run(query);
          };
          return work({ ...session, run });
        },
        options,
      ),
  };
  const end = () => {
    isOver = true;
  };
  running.then(end, end);
  while (!isOver) {
    const ids = await database.read(acme, async ({ build, rows }) =>
      rows(build.selectFrom("booking").select("id").where("workspace_id", "=", acme).orderBy("id"), { id: "id" }),
    );
    const collection = { owner: "app", id: "col_booking" };
    const task = { workspaceId: acme, collection, entry: "tak_tent" };
    for (let from = 0; from < ids.length; from += 5) {
      await takeAnew(
        { database: watched, model, tables },
        { ...task, ids: ids.slice(from, from + 5).map(({ id }) => String(id)) },
      );
    }
    rounds += 1;
  }
  const [first, second] = await running;
  t.diagnostic(`Taken anew ${rounds} times`);
  assert.ok(rounds >= 20, `only ${rounds} rounds`);
  assert.equal(changes, 0, "a row was not what follows from its booking");
  t.diagnostic(JSON.stringify([first.heard, second.heard]));

  const kept = Object.entries({ ...first.kept, ...second.kept });
  const open = kept
    .filter(([, { is }]) => is === "open")
    .map(([id, { tent, period }]) => {
      const [start, end] = [Date.parse(period.start), Date.parse(String(period.end)) + hour];
      return { id, tent, start, end };
    });
  for (const one of open) {
    const met = open.filter((two) => two.tent === one.tent && two.start < one.end && one.start < two.end);
    assert.deepEqual(met, [one], "two people heard yes for one tent");
  }
  const found = await database.read(acme, async ({ build, rows }) => {
    const all = (table: string) => build.selectFrom(table).where("workspace_id", "=", acme);
    const saved = await rows(all("booking").select(["id", "tent_id", "status", "period_start", "period_end"]), {
      ...{ id: "id", tent_id: "id", status: "text", period_start: "datetime", period_end: "datetime" },
    });
    const loans = await rows(all("loan").select(["id", "pool_id", "chairs"]), {
      ...{ id: "id", pool_id: "id", chairs: "integer" },
    });
    const ofTents = all("sys_taken").where("counts_with", "=", "thing");
    const places = await rows(all("place").select("id"), { id: "id" });
    const taken = await rows(ofTents.select(["record", "thing", "starts_at", "ends_at"]), {
      ...{ record: "id", thing: "id", starts_at: "datetime", ends_at: "datetime" },
    });
    return { saved, taken, loans, places };
  });
  const sorted = (texts: readonly string[]) => [...texts].toSorted();
  const textOf = (...parts: readonly unknown[]) => parts.join(" ");
  assert.deepEqual(
    sorted(found.saved.map((row) => textOf(row.id, row.tent_id, row.status, Date.parse(String(row.period_start))))),
    sorted(
      kept
        .filter(([, { is }]) => is !== "deleted")
        .map(([id, { tent, period, is }]) => textOf(id, tent, `st_${is}`, Date.parse(period.start))),
    ),
    "each yes is there, and nothing else",
  );
  assert.deepEqual(
    sorted(
      found.taken.map((row) =>
        textOf(row.record, row.thing, Date.parse(String(row.starts_at)), Date.parse(String(row.ends_at))),
      ),
    ),
    sorted(open.map(({ id, tent, start, end }) => textOf(id, tent, start, end))),
    "what is taken follows from the bookings",
  );
  const lent = { ...first.lent, ...second.lent };
  assert.deepEqual(
    sorted(found.loans.map((row) => textOf(row.id, row.pool_id, row.chairs))),
    sorted(Object.entries(lent).map(([id, { pool, chairs }]) => textOf(id, pool, chairs))),
  );
  // All loans of a pool are for the same two hours.
  const chairs = pools.map((id) =>
    Object.values(lent).reduce((sum, { pool, chairs: some }) => (pool === id ? sum + some : sum), 0),
  );
  t.diagnostic(`Chairs of each pool: ${chairs.join(" ")}`);
  assert.ok(chairs.every((sum) => sum <= 10) && chairs.includes(10), chairs.join(" "));
  const seated = { ...first.seated, ...second.seated };
  assert.deepEqual(sorted(found.places.map((row) => String(row.id))), sorted(Object.keys(seated)));
  const seats = sorted(Object.values(seated).map(({ event, seat }) => textOf(event, seat)));
  assert.deepEqual(seats, [...new Set(seats)], "a seat was given out twice");
  assert.ok(seats.length >= events.length * 2, "too few seats to show anything");
  const heard = (word: string) => (first.heard[word] ?? 0) + (second.heard[word] ?? 0);
  assert.ok(heard("saved") > 100 && heard("taken") > 50, "too few of one answer to show anything");
  const asked = [first, second].flatMap((one) => Object.values(one.heard)).reduce((sum, one) => sum + one, 0);
  assert.ok(asked - heard("saved") - heard("taken") <= 10, "more than a few heard that too much is going on");
});
