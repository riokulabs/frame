// How often an app says that it still waits for its database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { waitUntilOpen } from "../../src/run/wait.ts";

test("whoever looks at an app that waits hears each new reason at once, and after each minute that it goes on", async () => {
  let clock = 5_000;
  const said: [code: string | undefined, seconds: number][] = [];
  const stop = new AbortController();
  const attempt = async () => {
    const serverCode = clock < 95_000 ? "28P01" : "ECONNREFUSED";
    return {
      ok: false as const,
      problem: { code: "database.unavailable" as const, message: serverCode, serverCode, where: [], fix: "" },
    };
  };
  const pause = async (milliseconds: number) => {
    clock += milliseconds;
    if (clock > 200_000) {
      stop.abort();
    }
  };
  const say = (problem: object, seconds: number) =>
    void said.push(["serverCode" in problem ? String(problem.serverCode) : undefined, seconds]);
  assert.equal(
    await waitUntilOpen({ attempt, giveUp: async () => {} }, say, stop.signal, pause, () => clock),
    undefined,
  );
  // The pauses are 1, 2, 4, 8, 16 and then 30 seconds.
  assert.deepEqual(said, [
    ["28P01", 0],
    ["28P01", 61],
    ["ECONNREFUSED", 91],
    ["ECONNREFUSED", 151],
  ]);
});
