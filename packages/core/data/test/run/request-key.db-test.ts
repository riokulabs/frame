// The rows of repeat keys: how long one counts, and what somebody hears while another request is saving it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stored } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import type { RequestKey } from "../../src/save/save.ts";
import { access, acme, birch, catalog, model } from "../save/support/desk.ts";
import { databaseFor, onceOf } from "../support/database.ts";

const once = onceOf(test);

const never = new AbortController().signal;
const day = "2026-12-24T10:00:00.000Z";
const key: RequestKey = { caller: "member:1", action: "ticket.create", key: "k1", ofJob: false, now: day };
const nextDay = { ...key, now: "2026-12-25T10:00:00.000Z" };

once(
  "(S) a key counts for one workspace, caller and action, and for 24 hours unless it is that of a job",
  async (t) => {
    const { database, tables } = await databaseFor(t, model);
    const { attempt, answerOf } = makeRecordStore(database, { model, tables, access, catalog });
    const save = (one: RequestKey, answer: string) =>
      attempt(
        acme,
        async ({ claimKey, saveAnswer }) => {
          const claimed = await claimKey(one, "hash");
          if (claimed === "new") {
            await saveAnswer(one, { answer });
          }
          return claimed;
        },
        never,
      );
    const first = { inputHash: "hash", answer: { answer: "first" } };
    assert.deepEqual([await save(key, "first"), await save(key, "second")], ["new", "there"]);
    assert.deepEqual([await answerOf(acme, key, false), await answerOf(acme, key, true)], [first, first]);
    assert.equal(await answerOf(birch, key, true), undefined);
    for (const other of [{ caller: "member:2" }, { action: "ticket.update" }, { key: "K1" }]) {
      assert.equal(await answerOf(acme, { ...key, ...other }, true), undefined);
    }
    const ofJob = { ...nextDay, ofJob: true };
    assert.deepEqual([await answerOf(acme, ofJob, false), await save(ofJob, "second")], [first, "there"]);
    assert.deepEqual([await answerOf(acme, nextDay, true), await save(nextDay, "second")], [undefined, "new"]);
  },
);

test("(S) the ID of a message counts for 30 days or for good, and does not look old to whoever deletes old keys", async (t) => {
  const { database, tables } = await databaseFor(t, model);
  const { attempt } = makeRecordStore(database, { model, tables, access, catalog });
  const claimAfter = (days: number, keptFor: "30 days" | "always") => {
    const now = new Date(Date.parse(day) + days * 86_400_000).toISOString();
    return attempt(acme, ({ claimKey }) => claimKey({ ...key, key: keptFor, keptFor, now }, "message"), never);
  };
  assert.deepEqual([await claimAfter(0, "30 days"), await claimAfter(0, "always")], ["new", "new"]);
  assert.deepEqual([await claimAfter(29.9, "30 days"), await claimAfter(10_000, "always")], ["there", "there"]);
  const old = await database.read(acme, ({ build, rows }) => {
    const before = stored("datetime", new Date(Date.parse(day) + 29 * 86_400_000 - 1).toISOString());
    const query = build.selectFrom("sys_request_key").select("key").where("workspace_id", "=", acme);
    return rows(query.where("saved_at", "<", before), { key: "text" });
  });
  assert.deepEqual(old, []);
  assert.equal(await claimAfter(30, "30 days"), "new");
});

test("(S) while a request is saving a key, another one waits once, and hears that it is busy or what became of it", async (t) => {
  const { database, tables } = await databaseFor(t, model);
  const { attempt, answerOf } = makeRecordStore(database, { model, tables, access, catalog });
  const [claimed, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const saving = attempt(
    acme,
    async ({ claimKey }) => {
      await claimKey(key, "hash");
      claimed.resolve();
      await goOn.promise;
      throw new Error("It failed.");
    },
    never,
  );
  const failed = assert.rejects(saving, /It failed/u);
  let tries = 0;
  const claim = () =>
    attempt(
      acme,
      ({ claimKey }) => {
        tries += 1;
        return claimKey(key, "hash");
      },
      never,
    );
  await claimed.promise;
  assert.equal(await answerOf(acme, key, false), undefined);
  // As a collision it would run again, and wait again, until the time of the action is over.
  assert.deepEqual([await claim(), tries], ["busy", 1]);
  goOn.resolve();
  await failed;
  assert.equal(await claim(), "new");
});
