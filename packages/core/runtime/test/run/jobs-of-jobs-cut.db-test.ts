// What a job starts is saved together with its end, or not at all, whatever happens to the process or the connection.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { engine } from "../support/watched-server.ts";
import { fanDesk, three } from "./support/fan-app.ts";

test("(S) a process that ends right before the end of its job is saved has started nothing, and right after it all, once", async (t) => {
  const before = await fanDesk(t, { ENDS: "before" });
  await before.begin("fan");
  await before.ended;
  assert.deepEqual(await before.left(), { jobs: [["ticket.fan", "running", null]], requests: 1, counts: [] });
  await before.start({ ENDS: undefined });
  await before.makeDue("running");
  assert.deepEqual(await before.until(({ jobs }) => jobs.length === 3), three);

  const after = await fanDesk(t, { ENDS: "after" });
  await after.begin("fan");
  await after.ended;
  assert.deepEqual(await after.left(), three);
});

test("(S) if the connection is cut in the middle, or nobody hears whether it was saved, the code does not run again", async (t) => {
  for (const cut of ["between two statements", "after the COMMIT"]) {
    const { begin, until, left, calls, output, cutAt } = await fanDesk(
      t,
      cut === "after the COMMIT" ? { ENDS: "unheard" } : {},
    );
    if (cut === "between two statements") {
      const quote = engine === "postgres" ? '"' : "`";
      cutAt(`sys_job_count${quote} set`);
    }
    await begin("fan");
    await until(({ jobs }) => jobs.length === 3);
    // The worker asks once more after a second.
    await pause(1_500);
    assert.deepEqual([await left(), await calls()], [three, ["fan 1"]], cut);
    assert.doesNotMatch(output.stderr, /did not succeed|has failed/u, cut);
  }
});
