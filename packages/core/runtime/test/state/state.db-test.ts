// The state of an app on a real server: work that is late, a database that is away or says nothing, and that it is well again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { expand, makeTestDatabase, openDirectory, readHistory, stored } from "@unpublished/database";
import { attemptsToOpen } from "../../src/run/open.ts";
import { watchState } from "../../src/state/state.ts";
import { atEnd } from "../support/at-end.ts";
import { appWith, example, migrated } from "../support/example-app.ts";
import { engine, first, server, setup, watched } from "../support/watched-server.ts";

const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const keys = { markKeys: [], accountKeys: { tries: key, known: key } };
const secret = "s3cret";

test(`${engine}: (S) the state names what is wrong, still shows the rest, and names no company and nothing that a job was given`, async (t) => {
  const read = await readHistory(await migrated(await appWith(example)));
  assert.ok(read.ok);
  const { history } = read;
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  atEnd(t, remove);
  assert.ok((await expand({ database: { ...setup, name }, history })).ok);
  const between = await watched(t, server);
  const place = { ...setup, keyOf: () => undefined, name, port: between.port, max: 2 };
  const attempts = attemptsToOpen(place, history, keys);
  const opened = await attempts.attempt();
  assert.ok(opened.ok);
  const { database } = opened.open;
  const directory = await openDirectory({ ...setup, name });
  const [company] = await directory.list().finally(directory.close);
  assert.ok(company);

  const log = { state: () => ({ isClosed: false, dropped: 0 }) };
  const sources = { release: "1.2.0", databases: { database, history }, log };
  const state = watchState(sources, { everyMs: 3_600_000, answerMs: 1_000, now: Date.now });
  await state.ask();
  const before = between.seen.opened;
  const well = await state.ask();
  assert.equal(between.seen.opened, before, "the looks go one after the other, on the connection that is there");
  assert.deepEqual(well, {
    ...{ status: "ok", release: "1.2.0", database: { status: "ok", engine } },
    jobs: { status: "ok", failed: 0, schedules: [] },
    ...{ log: { status: "ok", dropped: 0 }, numbers: { status: "ok", sending: false } },
  });

  const at = stored("datetime", "2026-01-01T08:00:00Z");
  await database.transaction(company.id, ({ build, run }) =>
    run(
      build.insertInto("sys_job").values({
        ...{ workspace_id: company.id, id: "019b0000-0000-7000-8000-000000000001", name: "ticket.confirm" },
        ...{ state: "waiting", at, first_due: at, request: "r1", try: 0, lost: 0, form: 1 },
        ...{ input: stored("json", { note: secret }), asker: stored("json", { kind: "member", member: secret }) },
      }),
    ),
  );
  const late = await state.ask();
  assert.deepEqual([late.status, late.database?.status, late.jobs?.status], ["problem", "ok", "problem"]);
  assert.ok((late.jobs?.oldestSeconds ?? 0) > 3_600 && late.jobs?.since !== undefined && late.jobs.fix !== undefined);
  assert.doesNotMatch(JSON.stringify(late), new RegExp(`${secret}|${company.id}|${company.name}`, "u"));

  between.away(true);
  const away = await state.ask();
  assert.deepEqual(
    [away.status, away.database?.status, away.database?.code, away.jobs, away.log.status],
    ["problem", "problem", "database.unavailable", { status: "unknown" }, "ok"],
  );
  assert.ok(away.database?.since !== undefined);
  between.away(false);
  await database.transaction(company.id, ({ build, run }) =>
    run(build.deleteFrom("sys_job").where("workspace_id", "=", company.id)),
  );
  // It answers no more, from the next word on.
  const held = between.holdAt("sys_");
  const silent = await state.ask();
  const letGo = await held;
  const parts = [silent.database?.status, silent.jobs?.status].toSorted();
  assert.deepEqual([silent.status, parts, silent.log.status], ["unknown", ["ok", "unknown"], "ok"]);
  letGo();
  // The look that was broken off needs a moment to end, and until then no other one begins.
  let again = await state.ask();
  for (const end = performance.now() + 5_000; again.status === "unknown" && performance.now() < end; ) {
    await new Promise((goOn) => setTimeout(goOn, 20));
    again = await state.ask();
  }
  assert.deepEqual([again.status, again.jobs?.oldestSeconds], ["ok", undefined]);
  assert.ok(again.database?.since !== undefined);
  await state.stop();
  await attempts.giveUp();
});
