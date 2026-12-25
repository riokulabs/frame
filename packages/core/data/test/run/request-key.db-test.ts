// The rows of repeat keys: how long one counts, and what somebody hears while another request is saving it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRecordStore } from "../../src/run/run.ts";
import type { RequestKey } from "../../src/save/save.ts";
import { access, acme, birch, catalog, model } from "../save/support/desk.ts";
import { databaseFor } from "../support/database.ts";

const never = new AbortController().signal;
const day = "2026-12-24T10:00:00.000Z";
const key: RequestKey = { caller: "member:1", action: "ticket.create", key: "k1", ofJob: false, now: day };
const nextDay = { ...key, now: "2026-12-25T10:00:00.000Z" };

test("(S) a key counts for one workspace, caller and action, and for 24 hours unless it is that of a job", async (t) => {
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
  assert.equal(await answerOf(acme, key, true), "busy");
  // As a collision it would run again, and wait again, until the time of the action is over.
  assert.deepEqual([await claim(), tries], ["busy", 1]);
  goOn.resolve();
  await failed;
  assert.equal(await claim(), "new");
});
