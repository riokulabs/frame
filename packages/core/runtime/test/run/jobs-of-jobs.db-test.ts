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

test("(S) a job of 40 steps runs to its end, and the first number in a chain says how many jobs may follow", async (t) => {
  const { begin, until, calls, output } = await fanDesk(t);
  await begin("steps");
  await until(({ jobs, counts }) => jobs.length === 0 && counts[0] === 39);
  assert.equal((await calls()).filter((one) => one === "step").length, 40);
  // Started by a wide one, it may start more than its own definition says.
  await begin("wide");
  await until(({ jobs, counts }) => jobs.length === 0 && counts.includes(3));
  await begin("narrow");
  const { jobs } = await until((now) => now.jobs[0]?.[1] === "failed");
  assert.deepEqual(jobs, [["ticket.narrow", "failed", "job.too_many"]]);
  assert.match(
    output.stderr,
    /more jobs than may follow from one request, which are 1\. Nothing of this change was saved/u,
  );
});

test("(S) a record that is hidden from the job when it ends keeps everything back, and the next try hands on another", async (t) => {
  const { begin, until, makeDue, calls, output } = await fanDesk(t);
  for (const [index, name] of ["saves", "reads"].entries()) {
    await begin(name);
    const { jobs } = await until((now) => now.jobs[0]?.[1] === "later");
    assert.deepEqual(jobs, [[`ticket.${name}`, "later", "data.not_found"]]);
    await makeDue("later");
    await until((now) => now.jobs.length === 0);
    assert.equal((await calls()).length, index + 1);
  }
  assert.match(output.stderr, /gave the job ticket\.gone a record in ticket that whoever asked may not read/u);
  assert.doesNotMatch(output.stderr, /0000000000ff/u);
});

test("(S) a person who is suspended while their job runs starts nothing any more, also no job with a role", async (t) => {
  const { begin, until, said, tell, setState } = await fanDesk(t);
  await begin("waits");
  await said("It waits.");
  await setState("suspended");
  tell("goOn");
  const { jobs } = await until((now) => now.jobs[0]?.[1] === "failed");
  assert.deepEqual(jobs, [["ticket.waits", "failed", "auth.principal_inactive"]]);
});
