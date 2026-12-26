// `jobs --schedules` on each server, and `jobs retry` for work at fixed times: the real program, as a process of its own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stored } from "@unpublished/database";
import { switchedToMany } from "./support/database-app.ts";
import { idOf, jobDesk } from "./support/job-desk.ts";

test("(S) the work at fixed times is shown for each company, late and failed first, and a failed run waits for another one", async (t) => {
  const { app, name, ask, add, database } = await jobDesk(t);
  const { many } = await switchedToMany(t, app, name);
  const create = async (word: string) =>
    JSON.parse((await ask(["workspace", "create", word, "--json"], many)).lines[0] ?? "").result.id;
  const [acme, birch] = [await create("acme"), await create("birch")];
  const see = async (...args: string[]) => (await ask(["jobs", "--schedules", ...args], many)).lines;
  assert.deepEqual(await see(), ["The app has no work at fixed times."]);
  await add(acme, [
    { id: 1, name: "customer.sweep" },
    { id: 2, name: "customer.sweep", state: "running" },
  ]);
  await database(async (open) => {
    const at = (text: string) => stored("datetime", text);
    const [first, last, next] = [at("2026-12-01T08:00:00Z"), at("2026-12-03T08:00:00Z"), at("2099-01-01T08:00:00Z")];
    const row = { name: "customer.sweep", says: "x", next, left_out: 0 };
    const run = { run: idOf(2), due_first: first, due_last: first, began: first, latest: last, left_out: 2 };
    for (const [workspace, more] of [
      [acme, run],
      [birch, { next: first }],
    ] as const) {
      await open.transaction(workspace, ({ build, run: send }) =>
        send(build.insertInto("sys_schedule").values({ workspace_id: workspace, ...row, ...more })),
      );
    }
  });
  const [day, third] = ["2026-12-01T08:00:00.000Z", "2026-12-03T08:00:00.000Z"];
  const late = `customer.sweep  birch  LATE since ${day}  no run yet  next ${day}`;
  const goesOn = `customer.sweep  acme  goes on  last due ${third}  began ${day}  left out 2, the last one ${third}  next 2099-01-01T08:00:00.000Z`;
  assert.deepEqual(await see(), [late, goesOn]);
  assert.deepEqual(await see("--workspace=acme"), [goesOn]);
  const { result } = JSON.parse((await see("--workspace=birch", "--json"))[0] ?? "");
  assert.deepEqual(result, {
    schedules: [
      {
        ...{ name: "customer.sweep", workspace: { id: birch, name: "birch" }, run: "none", code: null, leftOut: 0 },
        ...{ lastDue: null, began: null, next: day, lateSince: day },
      },
    ],
    notShown: 0,
  });
  assert.equal((await see("--name=customer.nothing"))[0], "error job.not_found");
  assert.equal((await see("--workspace=cedar"))[0], "error workspace.not_found");

  const other = [
    "error job.other_run",
    "  This is work at fixed times, and another run of it waits or goes on. Nothing was changed.",
  ];
  for (const args of [[idOf(1)], ["--name=customer.sweep"]]) {
    const { status, lines } = await ask(["jobs", "retry", ...args], many);
    assert.deepEqual([status, ...lines.slice(0, 2)], [1, ...other], args.join());
  }
  assert.equal((await ask(["jobs", "retry", "--schedules"], many)).lines[0], "error cli.unknown_option");
});
