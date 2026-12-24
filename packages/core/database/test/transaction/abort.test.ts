import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { repeat, runOnce, type Work } from "../../src/transaction/repeat.ts";

/** Notes how it ended. */
const transactionOn = (arrived: string[]) => ({
  query: async () => ({ rows: [], columns: [], types: [], count: 0 }),
  commit: async () => void arrived.push("commit"),
  undo: async () => void arrived.push("undo"),
});

test("RFC 16 rule 26: aborted between two tries, it does not begin again", async () => {
  const stop = new AbortController();
  const reason = new Error("The caller went away.");
  let tries = 0;
  const attempt = async () => {
    tries += 1;
    return { again: undefined };
  };
  const pause = async () => stop.abort(reason);
  await assert.rejects(repeat(attempt, stop.signal, pause), (error) => error === reason);
  assert.equal(tries, 1);
});

test("RFC 16 rule 26: a stopped function that goes on asking does not hold up the undoing", async () => {
  const arrived: string[] = [];
  const stop = new AbortController();
  const reason = new Error("The caller went away.");
  const transaction = transactionOn(arrived);
  let asked = 0;
  const run = async (work: Work) => {
    stop.abort(reason);
    for (; asked < 1000; asked += 1) {
      await work(async () => void arrived.push("a")).catch(() => {});
    }
  };
  await assert.rejects(runOnce(transaction, run, stop.signal), (error) => error === reason);
  assert.deepEqual(arrived, ["undo"]);
  assert.ok(asked < 1000, "it was waited for");
});

test("RFC 16 rule 26: aborted while the end waits for forgotten statements, none that is in line starts", async () => {
  const arrived: string[] = [];
  const stop = new AbortController();
  const reason = new Error("The caller went away.");
  const transaction = transactionOn(arrived);
  const run = async (work: Work) => {
    void work(async () => {
      arrived.push("a");
      await new Promise(setImmediate);
      // By now the function has ended.
      stop.abort(reason);
    });
    void work(async () => void arrived.push("b"));
  };
  await assert.rejects(runOnce(transaction, run, stop.signal), (error) => error === reason);
  assert.deepEqual(arrived, ["a", "undo"]);
});

test("RFC 16 rule 26: aborted while the transaction begins, the function never runs", async () => {
  const arrived: string[] = [];
  const reason = new Error("The caller went away.");
  const transaction = transactionOn(arrived);
  const run = async () => void arrived.push("function");
  await assert.rejects(runOnce(transaction, run, AbortSignal.abort(reason)), (error) => error === reason);
  assert.deepEqual(arrived, ["undo"]);
});

test("RFC 16 rule 26: aborted after saving began, the caller hears how the saving ended", async () => {
  const stop = new AbortController();
  const failed = new Error("The saving failed.");
  const transaction = {
    ...transactionOn([]),
    commit: async () => {
      stop.abort(new Error("The caller went away."));
      throw failed;
    },
  };
  await assert.rejects(
    runOnce(transaction, async () => {}, stop.signal),
    (error) => error === failed,
  );
});

test("RFC 16 rule 26: aborted after a plain function threw at once, nothing ends the process", async () => {
  const unheard: unknown[] = [];
  const hear = (error: unknown) => unheard.push(error);
  process.on("unhandledRejection", hear);
  const [arrived, stop] = [[] as string[], new AbortController()];
  const reason = new Error("The caller went away.");
  const run = (work: Work): Promise<void> => {
    void work(async () => {
      await new Promise(setImmediate);
      stop.abort(reason);
    });
    throw new Error("at once");
  };
  await assert.rejects(runOnce(transactionOn(arrived), run, stop.signal), (error) => error === reason);
  await new Promise(setImmediate);
  process.off("unhandledRejection", hear);
  assert.deepEqual([arrived, unheard], [["undo"], []]);
});

test("RFC 16 rule 26: a signal that lives on keeps nothing of a call that is over", async () => {
  const { signal } = new AbortController();
  await runOnce(transactionOn([]), async () => {}, signal);
  const failed = new Error("thrown by the function");
  const run = async () => {
    throw failed;
  };
  await assert.rejects(runOnce(transactionOn([]), run, signal), (error) => error === failed);
  assert.equal(getEventListeners(signal, "abort").length, 0);
});
