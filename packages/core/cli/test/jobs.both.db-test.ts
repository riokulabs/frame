// `jobs` and `jobs retry` on each server: the real program, as a process of its own.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { switchedToMany } from "./support/database-app.ts";
import { idOf, jobDesk, secret } from "./support/job-desk.ts";

const help = 'To start one again: "fw-dev jobs retry" and its ID.';
const line = (id: number, name: string, workspace: string) =>
  `2026-12-01T08:00:00.000Z  ${idOf(id)}  ${name}  ${workspace}  job.failed`;

test("(S) failed jobs are listed for each company and started again, and nothing of what they were given is shown", async (t) => {
  const { app, name, ask, add, database } = await jobDesk(t);
  const { many } = await switchedToMany(t, app, name);
  const create = async (word: string) =>
    JSON.parse((await ask(["workspace", "create", word, "--json"], many)).lines[0] ?? "").result.id;
  const [acme, birch] = [await create("acme"), await create("birch")];
  assert.deepEqual(await ask(["jobs"], many), { status: 0, lines: ["No job has failed."], stderr: "" });
  await add(acme, [
    { id: 1, reason: "No mailbox." },
    { id: 2, name: "customer.count" },
    { id: 3, state: "running" },
  ]);
  await add(birch, [{ id: 4 }]);

  const [first, second, fourth] = [
    `${line(1, "customer.tell", "acme")}  No mailbox.`,
    line(2, "customer.count", "acme"),
    line(4, "customer.tell", "birch"),
  ];
  assert.deepEqual((await ask(["jobs"], many)).lines, [fourth, second, first, help]);
  assert.deepEqual((await ask(["jobs", "--workspace=acme"], many)).lines, [second, first, help]);
  assert.deepEqual((await ask(["jobs", "--workspace=acme", "--name=customer.tell"], many)).lines, [first, help]);
  const { lines } = await ask(["jobs", "--name=customer.count", "--json"], many);
  const listed = {
    id: idOf(2),
    name: "customer.count",
    code: "job.failed",
    reason: null,
    since: "2026-12-01T08:00:00.000Z",
  };
  const result = { failed: [{ ...listed, workspace: { id: acme, name: "acme" } }], more: false };
  assert.deepEqual(JSON.parse(lines[0] ?? ""), { ok: true, result, problems: [] });

  const retry = async (...args: string[]) => {
    const { status, lines } = await ask(["jobs", "retry", ...args], many);
    return [status, ...lines.slice(0, 2)];
  };
  assert.deepEqual(await retry(idOf(2).toUpperCase()), [0, "Started 1 job again."]);
  for (const [args, status, code, message] of [
    [[idOf(2)], 1, "job.not_failed", "This job has not failed: it waits for its turn. Nothing was changed."],
    [[idOf(3)], 1, "job.not_failed", "This job has not failed: it runs. Nothing was changed."],
    [[idOf(9)], 1, "job.not_found", "There is no job with this ID. One that came to its end is gone."],
    [["--name=customer.nothing"], 1, "job.not_failed", 'No job named "customer.nothing" has failed.'],
    [[], 3, "cli.missing_value", "This command has to know which job to start again."],
    [[secret], 2, "cli.invalid_value", "What is given is no ID of a job."],
    [[idOf(1), "--name=customer.tell"], 2, "cli.invalid_value", "An ID and a name are given."],
  ] as const) {
    assert.deepEqual(await retry(...args), [status, `error ${code}`, `  ${message}`], args.join(" "));
  }
  assert.deepEqual(await retry("--name=customer.tell"), [0, "Started 2 jobs again."]);
  const reasons = await database((open) =>
    open.read(acme, ({ build, rows }) =>
      rows(build.selectFrom("sys_job").select(["reason"]).where("workspace_id", "=", acme), { reason: "text" }),
    ),
  );
  assert.deepEqual(new Set(reasons.map(({ reason }) => reason)), new Set([null]));
  assert.deepEqual((await ask(["jobs"], many)).lines, ["No job has failed."]);
  assert.equal((await ask(["jobs", "--workspace=cedar"], many)).lines[0], "error workspace.not_found");
});
