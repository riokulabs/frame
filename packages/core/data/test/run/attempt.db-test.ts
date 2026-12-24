import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { tryAgain } from "@unpublished/database";
import { makeRecordStore, sessionOf } from "../../src/run/run.ts";
import type { At, Attempt, CommitHead } from "../../src/save/save.ts";
import { access, acme, ana, anaId, birch, catalog, commitId, idOf, member, model, now } from "../save/support/desk.ts";
import { databaseFor } from "../support/database.ts";

async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const store = makeRecordStore(database, { model, tables, access, catalog });
  return { ...store, saved: (workspaceId: string) => store.at(workspaceId, everythingAt) };
}
/** The titles of the tickets, and how many actions the history has. */
async function everythingAt(at: At) {
  const { build, rows, workspaceId } = sessionOf(at);
  const tickets = build.selectFrom("ticket").select("title").where("workspace_id", "=", workspaceId).orderBy("title");
  const commits = build.selectFrom("sys_commit").select("id").where("workspace_id", "=", workspaceId);
  const titles = (await rows(tickets, { title: "text" })).map(({ title }) => title);
  return [titles, (await rows(commits, { id: "id" })).length];
}
/** One action of Ana that makes a ticket for each title. */
async function make({ begin }: Attempt, ...titles: string[]) {
  let next = 100;
  const head: CommitHead = {
    ...{ id: commitId, now, newId: () => idOf(next++), action: "ticket.create", cause: "request" },
    ...{ caller: "member:1", member: anaId },
  };
  const save = begin(head);
  const tickets = save.part({ name: "ticket.create", by: ana }, [member("writer")]).data("ticket");
  for (const title of titles) {
    await tickets.create({ title });
  }
  await save.end([]);
}
const nothing = [[], 0];
const never = new AbortController().signal;

test("RFC 24 rule 51: what the function gives comes back, and is saved for its workspace alone", async (t) => {
  const { attempt, saved } = await desk(t);
  const work = async (given: Attempt) => {
    assert.deepEqual(given.at, { workspaceId: acme }); // Nothing of the database is in it.
    await make(given, "broken screen", "no sound");
    return "an answer";
  };
  assert.equal(await attempt(acme, work, never), "an answer");
  assert.deepEqual([await saved(acme), await saved(birch)], [[["broken screen", "no sound"], 1], nothing]);
});

test("RFC 24 rule 51: what the function throws undoes everything and reaches the caller as it is", async (t) => {
  const { attempt, saved } = await desk(t);
  const thrown = new Error("a dry run");
  const work = async (given: Attempt) => {
    await make(given, "broken screen");
    throw thrown;
  };
  await assert.rejects(attempt(acme, work, never), (error) => error === thrown);
  assert.deepEqual(await saved(acme), nothing);
});

test("RFC 24 rule 51: after a collision the function runs again with a new attempt, and is saved once", async (t) => {
  const { attempt, saved } = await desk(t);
  const seen: Attempt[] = [];
  const work = async (given: Attempt) => {
    seen.push(given);
    await make(given, `try ${seen.length}`);
    if (seen.length < 3) {
      throw tryAgain();
    }
  };
  await attempt(acme, work, never);
  assert.equal(new Set(seen).size, 3);
  assert.equal(new Set(seen.map(({ at }) => at)).size, 3);
  assert.deepEqual(await saved(acme), [["try 3"], 1]);
});

test("RFC 16 rule 19: a function that collides each time runs four times, and nothing is saved", async (t) => {
  const { attempt, saved } = await desk(t);
  let runs = 0;
  const work = async (given: Attempt) => {
    runs += 1;
    await make(given, "broken screen");
    throw tryAgain();
  };
  await assert.rejects(attempt(acme, work, never), { name: "DatabaseError", code: "database.conflict" });
  assert.equal(runs, 4);
  assert.deepEqual(await saved(acme), nothing);
});

test("RFC 24 rule 51: at reads outside the transaction, and cannot write", async (t) => {
  const { attempt, at: read, saved } = await desk(t);
  const isWritten = Promise.withResolvers<void>();
  const isRead = Promise.withResolvers<void>();
  const work = async (given: Attempt) => {
    await make(given, "broken screen");
    isWritten.resolve();
    await isRead.promise;
    return everythingAt(given.at);
  };
  const answer = attempt(acme, work, never);
  await Promise.race([isWritten.promise, answer]);
  assert.deepEqual(await saved(acme).finally(isRead.resolve), nothing);
  assert.deepEqual(await answer, [["broken screen"], 1]);
  const write = (at: At) => {
    const { build, run, workspaceId } = sessionOf(at);
    return run(build.deleteFrom("ticket").where("workspace_id", "=", workspaceId));
  };
  await assert.rejects(read(acme, write), { code: "database.failed" });
  assert.deepEqual(await saved(acme), [["broken screen"], 1]);
});

test("a place that is over or was made by hand reaches no record", async (t) => {
  const { attempt, at: read } = await desk(t);
  const kept = [await attempt(acme, async ({ at }) => at, never), await read(acme, async (at) => at)];
  for (const at of kept) {
    await assert.rejects(everythingAt(at), { name: "TypeError", message: /after its function ended/ });
    await assert.rejects(everythingAt({ ...at }), {
      ...{ name: "TypeError", message: /did not come from "attempt" or "at"/ },
    });
  }
});

test("RFC 16 rule 26: a signal that is aborted before it begins runs nothing", async (t) => {
  const { attempt } = await desk(t);
  const reason = new Error("too slow");
  const work = () => assert.fail("it ran");
  await assert.rejects(attempt(acme, work, AbortSignal.abort(reason)), (error) => error === reason);
});

test("RFC 16 rule 26: after a signal the next statement does not run", async (t) => {
  const { attempt, saved } = await desk(t);
  const reason = new Error("too slow");
  const stop = new AbortController();
  const seen: unknown[] = [];
  const work = async (given: Attempt) => {
    await make(given, "broken screen");
    stop.abort(reason);
    await everythingAt(given.at).catch((error) => seen.push(error));
  };
  await assert.rejects(attempt(acme, work, stop.signal), (error) => error === reason);
  assert.deepEqual(seen, [reason]);
  assert.deepEqual(await saved(acme), nothing);
});

test("RFC 16 rule 26: a signal that is aborted meanwhile saves nothing, and nothing is tried again", async (t) => {
  const { attempt, saved } = await desk(t);
  const reason = new Error("too slow");
  for (const end of [undefined, tryAgain()]) {
    const stop = new AbortController();
    let runs = 0;
    const work = async (given: Attempt) => {
      runs += 1;
      await make(given, "broken screen");
      stop.abort(reason);
      if (end !== undefined) {
        throw end;
      }
    };
    await assert.rejects(attempt(acme, work, stop.signal), (error) => error === reason);
    assert.equal(runs, 1);
    assert.deepEqual(await saved(acme), nothing);
  }
});

test("RFC 16 rule 26: after the signal no further statement of the function starts", async (t) => {
  const { attempt, saved } = await desk(t);
  const reason = new Error("too slow");
  const stop = new AbortController();
  const heard: unknown[] = [];
  const work = async ({ at }: Attempt) => {
    await everythingAt(at);
    stop.abort(reason);
    await everythingAt(at).catch((error) => heard.push(error));
  };
  await assert.rejects(attempt(acme, work, stop.signal), (error) => error === reason);
  assert.deepEqual(heard, [reason]);
  assert.deepEqual(await saved(acme), nothing);
});
