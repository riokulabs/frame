// A collection with records begins to give something out, while an older release goes on that knows nothing of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fillRecords, givenOutTwice, takeAnew } from "@unpublished/data";
import { contract, DatabaseError, expand, openDatabase, storedNames, tablesOf } from "@unpublished/database";
import { contractApp, expandApp } from "../../src/prepare/expand-app.ts";
import { engine, setup } from "../support/watched-server.ts";
import { acme, birch, hours, idOf, link, ofTent, period, rowOf, statusOf, tentsOf, thingOf } from "./support/tents.ts";

const fields = [link("tent"), period, statusOf("active")];
const before = { "schema/tent.json": thingOf("tent"), "schema/booking.json": thingOf("booking", fields) };
const taking = (more: object = {}) => ({
  "schema/booking.json": thingOf("booking", fields, { takes: [{ ...ofTent, ...more }] }),
});

test(`${engine}: (S) with both releases at work, nothing is promised before it is true, and then no tent goes to two`, async (t) => {
  const { release, add, book, change, remove, taken, age, journal, outcomeOf } = await tentsOf(t, before);
  for (const workspace of [acme, birch]) {
    await add("tent", 1, {}, workspace);
    await add("tent", 2, {}, workspace);
  }
  await book(11, 1, hours(8, 10));
  await book(12, 1, hours(9, 11));
  await book(13, 1, hours(9, 11), { status: "st_off" });
  await book(14, 2, hours(8, 10), {}, birch);
  await book(15, 2, ["2026-02-01T08:00:00.000Z", "2026-02-01T10:00:00.000Z"]);
  await book(16, 2, ["2026-02-01T09:00:00.000Z", "2026-02-01T10:00:00.000Z"]);
  await release(taking({ after: 60 }));
  const lines = await journal();
  const twice = await outcomeOf(expandApp);
  assert.ok(typeof twice === "object");
  assert.equal(twice.code, "migration.given_out_twice");
  assert.match(twice.message, /^More is given out already than there is: 2 records /u);
  assert.doesNotMatch(JSON.stringify(twice), /019b0000|2099/u);
  assert.deepEqual([await journal(), await taken()], [lines, []], "a refusal changes nothing");

  await change("booking", 12, { period_start: hours(10)[0], period_end: hours(11)[0] });
  assert.equal(await outcomeOf(expandApp), "done");
  const over = [15, 16].map((id) => [
    ...[id, "app.tak_tent", 2, 1, `2026-02-01T0${id - 7}:00:00.000Z`, "2026-02-01T11:00:00.000Z"],
  ]);
  assert.deepEqual(await taken(), [rowOf(11, 1, 8, 11), rowOf(12, 1, 10, 12), ...over]);
  assert.deepEqual(await taken(birch), [rowOf(14, 2, 8, 11)]);

  // The older release books, moves, cancels and deletes, and gives one tent to two.
  await book(17, 2, hours(8, 10));
  await book(18, 2, hours(9, 10));
  await change("booking", 11, { period_start: hours(20)[0], period_end: hours(21)[0] });
  await change("booking", 14, { status: "st_off" }, birch);
  await remove("booking", 12);
  await age();
  const expanded = await journal();
  const still = await outcomeOf(contractApp);
  assert.ok(typeof still === "object");
  assert.deepEqual([still.code, /: 2 records /u.test(still.message)], ["migration.given_out_twice", true]);
  assert.deepEqual(await journal(), expanded, "it can still be taken back");

  await change("booking", 18, { tent_id: null });
  assert.equal(await outcomeOf(contractApp), "done");
  assert.deepEqual(await taken(), [rowOf(11, 1, 20, 22), ...over, rowOf(17, 2, 8, 11)]);
  assert.deepEqual(await taken(birch), []);
});

test(`${engine}: (S) a state that begins or stops to count as canceled takes from the records that are there, or gives back`, async (t) => {
  const { release, add, book, taken, outcomeOf } = await tentsOf(t, { ...before, ...taking() });
  await add("tent", 1, {});
  await book(11, 1, hours(8, 10));
  await book(12, 1, hours(9, 11), { status: "st_off" });
  await book(13, 1, hours(12, 14), { status: "st_lost" });
  await release({
    "schema/booking.json": thingOf("booking", [link("tent"), period, statusOf("canceled")], { takes: [ofTent] }),
  });
  assert.equal(await outcomeOf(expandApp), "done");
  assert.deepEqual(await taken(), [rowOf(11, 1, 8, 10)], "13 is canceled now");

  // Now lost ones count again, and another one has its time meanwhile.
  await book(14, 1, hours(13, 15));
  await release(taking());
  const twice = await outcomeOf(expandApp);
  assert.ok(typeof twice === "object" && twice.code === "migration.given_out_twice");
  assert.deepEqual(await taken(), [rowOf(11, 1, 8, 10)]);
});

test(`${engine}: (S) more time afterwards changes no row, and those of an entry that is gone stay until no older release counts with them`, async (t) => {
  const { release, add, book, taken, age, journal, outcomeOf } = await tentsOf(t, before);
  await add("tent", 1, {});
  await book(11, 1, hours(8, 10));
  await book(12, 1, hours(10, 12));
  await release(taking());
  assert.equal(await outcomeOf(expandApp), "done");
  // More time afterwards counts for what is given out from then on. Nobody promised it before.
  await release(taking({ after: 90 }));
  await release({ "schema/booking.json": thingOf("booking", fields) });
  assert.equal(await outcomeOf(expandApp), "done");
  const rows = [rowOf(11, 1, 8, 10), rowOf(12, 1, 10, 12)];
  assert.deepEqual(await taken(), rows);
  await age();
  assert.equal(await outcomeOf(contractApp), "done");
  assert.deepEqual(await taken(), []);
  assert.ok((await journal()).includes("contract remove-taken app.tak_tent"));
});

test(`${engine}: (S) fields that come with the entry are counted with their fill value, before anything is changed`, async (t) => {
  const pool = thingOf("pool", [{ id: "fld_size", name: "size", type: "integer", required: true, personal: false }]);
  const loan = [link("pool"), period];
  const { release, add, change, taken, journal, outcomeOf } = await tentsOf(t, {
    ...{ "schema/pool.json": pool, "schema/loan.json": thingOf("loan", loan) },
  });
  await add("pool", 1, { size: 10 });
  const [start, end] = hours(8, 10);
  for (const id of [11, 12, 13]) {
    await add("loan", id, { pool_id: idOf(1), period_start: start, period_end: end });
  }
  const chairs = { id: "fld_chairs", name: "chairs", type: "integer", min: 1, required: true, personal: false };
  const takes = [{ id: "tak_pool", thing: "pool", during: "period", of: "size", amount: "chairs" }];
  const field = { collection: { owner: "app", id: "col_loan" }, field: { owner: "app", id: "fld_chairs" } };
  await release(
    { "schema/loan.json": thingOf("loan", [...loan, chairs], { takes }) },
    { fill: [{ ...field, value: 4 }] },
  );
  const lines = await journal();
  const twice = await outcomeOf(expandApp);
  assert.ok(typeof twice === "object");
  assert.deepEqual([twice.code, /: 3 records /u.test(twice.message)], ["migration.given_out_twice", true]);
  assert.deepEqual(await journal(), lines);
  await change("pool", 1, { size: 12 });
  assert.equal(await outcomeOf(expandApp), "done");
  const rows = [11, 12, 13].map((id) => rowOf(id, 1, 8, 10, "app.tak_pool", 4));
  assert.deepEqual(await taken(), rows);
});

test(`${engine}: (S) while its plugin is off, what is given out stays, and coming back it is worked out anew`, async (t) => {
  const plugin = {
    "node_modules/camp/package.json": { type: "module" },
    "node_modules/camp/plugin.manifest.json": {
      format: 1,
      framework: "~0.0.0",
      key: "camp",
      module: "./index.js",
      schema: ["camp.hut", "camp.stay"],
    },
    "node_modules/camp/index.js": 'export default { key: "camp" };',
    "node_modules/camp/schema/hut.json": thingOf("camp.hut"),
    "node_modules/camp/schema/stay.json": thingOf("camp.stay", [link("camp.hut", "hut"), period], {
      takes: [{ id: "tak_hut", thing: "hut", during: "period" }],
    }),
  };
  const on = { "app.config.json": { app: "tents", plugins: ["camp"] } };
  const { release, add, remove, taken, outcomeOf } = await tentsOf(t, {
    ...before,
    ...plugin,
    ...on,
  });
  const [hut, stay] = ["camp__hut", "camp__stay"];
  await add(hut, 1, {});
  const [start, end] = hours(8, 10);
  await add(stay, 11, { hut_id: idOf(1), period_start: start, period_end: end });
  await add(stay, 12, { hut_id: idOf(1), period_start: end, period_end: null });
  await release({ "app.config.json": { app: "tents", plugins: [] } });
  assert.equal(await outcomeOf(expandApp), "done");
  await remove(stay, 12);
  await release(on);
  assert.equal(await outcomeOf(expandApp), "done");
  assert.deepEqual(await taken(), [rowOf(11, 1, 8, 10, "camp.tak_hut")]);
});

test(`${engine}: a run that stops between two entries goes on there, and contracting works out what came in between`, async (t) => {
  const ofRepair = [
    { ...link("tent"), id: "fld_repaired" },
    { ...period, id: "fld_repairing" },
  ];
  const both = { ...before, "schema/repair.json": thingOf("repair", ofRepair) };
  const { release, optionsNow, add, book, change, taken, age, outcomeOf } = await tentsOf(t, both);
  await add("tent", 1, {});
  await book(11, 1, hours(8, 10));
  const [start, end] = hours(10, 12);
  await add("repair", 21, { tent_id: idOf(1), period_start: start, period_end: end });
  await release({
    ...taking(),
    "schema/repair.json": thingOf("repair", ofRepair, { takes: [{ ...ofTent, id: "tak_repair" }] }),
  });
  const options = await optionsNow();
  const { finished } = options.history;
  const model = finished.at(-1)?.migration.model ?? assert.fail();
  const built = tablesOf(engine, model, storedNames({ finished }));
  assert.ok(built.ok);
  const database = await openDatabase({ ...options.database, ...setup, name: options.database.name, max: 1 });
  const place = { database, model, tables: built.tables };
  const [stop, reason] = [new AbortController(), new Error("told to stop")];
  let tries = 0;
  const noCode = async () => assert.fail("No code is run here.");
  const work = {
    ...{ readForCode: noCode, saveWorkedOut: noCode },
    fill: (task: Parameters<typeof fillRecords>[1]) => fillRecords(place, task),
    givenOutTwice: (task: Parameters<typeof givenOutTwice>[1]) => givenOutTwice(place, task),
    takeAnew: async (task: Parameters<typeof takeAnew>[1]) => {
      tries += 1;
      if (tries === 1) {
        throw new DatabaseError("database.conflict", "Others were first.", { code: "40P01", statement: "" });
      }
      await takeAnew(place, task);
      stop.abort(reason);
    },
  };
  await assert.rejects(expand({ ...options, work, signal: stop.signal }), reason);
  assert.equal(tries, 2, "a conflict does not end the run");
  assert.equal((await taken()).length, 1);
  // The older release is still there, and the next run goes on with the other entry alone.
  await book(12, 1, hours(14, 16));
  assert.equal(await outcomeOf(expandApp), "done");
  assert.equal((await taken()).length, 2);
  await age();
  // Everything is written anew, and the run ends before it has counted. Then the older release books once more.
  const ended = {
    ...work,
    takeAnew: (task: Parameters<typeof takeAnew>[1]) => takeAnew(place, task),
    givenOutTwice: () => Promise.reject(reason),
  };
  await assert.rejects(contract({ ...options, work: ended }), reason);
  await database.close();
  assert.deepEqual(await taken(), [rowOf(11, 1, 8, 10), rowOf(12, 1, 14, 16), rowOf(21, 1, 10, 12, "app.tak_repair")]);
  await book(13, 1, hours(15, 17));
  const twice = await outcomeOf(contractApp);
  assert.ok(typeof twice === "object" && twice.code === "migration.given_out_twice");
  await change("booking", 13, { period_start: hours(16)[0], period_end: hours(17)[0] });
  assert.equal(await outcomeOf(contractApp), "done");
  assert.deepEqual(await taken(), [
    rowOf(11, 1, 8, 10),
    rowOf(12, 1, 14, 16),
    rowOf(13, 1, 16, 17),
    rowOf(21, 1, 10, 12, "app.tak_repair"),
  ]);
});
