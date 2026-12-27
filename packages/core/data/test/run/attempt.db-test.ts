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
