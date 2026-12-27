// What a job starts is saved together with its end, or not at all, whatever happens to the process or the connection.
import assert from "node:assert/strict";
import { test } from "node:test";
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
