// Jobs in a started app that start others: for whom, how many, and what becomes of them if the job fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fanDesk, three } from "./support/fan-app.ts";

test("(S) a try that throws has started nothing, and the next one starts all of it once", async (t) => {
  const { begin, until, makeDue, calls } = await fanDesk(t, { THROWS: "yes" });
  await begin("fan");
  const waits = await until(({ jobs }) => jobs[0]?.[1] === "later");
  assert.deepEqual(waits, { jobs: [["ticket.fan", "later", "job.failed"]], requests: 1, counts: [] });
  await makeDue("later");
  assert.deepEqual([await until(({ jobs }) => jobs.length === 3), await calls()], [three, ["fan 1", "fan 2"]]);
});

test("(S) a job of a job with a role runs for whoever began it all, and not at all once they are suspended", async (t) => {
  const { begin, until, makeDue, calls, setState } = await fanDesk(t);
  await begin("change");
  const changed = await until(({ jobs }) => jobs[0]?.[0] === "ticket.part");
  assert.deepEqual(changed, { jobs: [["ticket.part", "later", null]], requests: 1, counts: [1] });
  await makeDue("later");
  await until(({ jobs }) => jobs.length === 0);
  await begin("fan");
  await until(({ jobs }) => jobs.length === 3);
  await setState("suspended");
  await makeDue("later");
  const { jobs } = await until((now) => now.jobs.every(([, state]) => state === "failed"));
  assert.deepEqual(jobs, Array(3).fill(["ticket.part", "failed", "auth.principal_inactive"]));
  await setState("active");
  assert.deepEqual(await calls(), ["of a change", "fan 1"]);
});
