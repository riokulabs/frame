// `jobs` and `jobs retry` on each server: the real program, as a process of its own.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { openDatabase, openDirectory, stored } from "@unpublished/database";
import { addressOf, appAfter, setup, switchedToMany } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";
import { startOnServer } from "./support/starting.ts";

const packages = join(import.meta.dirname, "../../../../node_modules/@unpublished");
const idOf = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const secret = "s3cret";

async function desk(t: TestContext, before: (app: string) => void = () => {}) {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  before(app);
  const variables = addressOf(name);
  /** What a person sees, and the exit code. */
  const ask = async (args: readonly string[], more: Record<string, string> = {}) => {
    const { status, stdout, stderr } = await runBeside(app, args, { ...variables, ...more });
    assert.doesNotMatch(stdout + stderr, /s3cret/u, args.join(" "));
    return { status, lines: stdout.split("\n").slice(0, -1), stderr };
  };
  const database = async <T>(work: (open: Awaited<ReturnType<typeof openDatabase>>) => Promise<T>) => {
    const open = await openDatabase({ ...setup, name, max: 1 });
    return work(open).finally(() => open.close());
  };
  /** Jobs as a worker leaves them. */
  const add = (workspace: string, jobs: readonly { id: number; name?: string; state?: string; asker?: object }[]) =>
    database((open) =>
      open.transaction(workspace, async ({ build, run }) => {
        const at = stored("datetime", "2026-12-01T08:00:00Z");
        const rows = jobs.map(
          ({ id, name = "customer.tell", state = "failed", asker = { kind: "member", member: secret } }) => ({
            ...{ workspace_id: workspace, id: idOf(id), name, state, at, first_due: at, try: 3, lost: 0, form: 1 },
            ...{
              input: stored("json", { note: secret }),
              asker: stored("json", asker as never),
              request: "r1",
              code: "job.failed",
            },
          }),
        );
        await run(build.insertInto("sys_job").values(rows));
      }),
    );
  return { app, name, variables, ask, add, database };
}
const help = 'To start one again: "fw-dev jobs retry" and its ID.';
const line = (id: number, name: string, workspace: string) =>
  `2026-12-01T08:00:00.000Z  ${idOf(id)}  ${name}  ${workspace}  job.failed`;

test("(S) failed jobs are listed for each company and started again, and nothing of what they were given is shown", async (t) => {
  const { app, name, ask, add } = await desk(t);
  const { many } = await switchedToMany(t, app, name);
  const create = async (word: string) =>
    JSON.parse((await ask(["workspace", "create", word, "--json"], many)).lines[0] ?? "").result.id;
  const [acme, birch] = [await create("acme"), await create("birch")];
  assert.deepEqual(await ask(["jobs"], many), { status: 0, lines: ["No job has failed."], stderr: "" });
  await add(acme, [{ id: 1 }, { id: 2, name: "customer.count" }, { id: 3, state: "running" }]);
  await add(birch, [{ id: 4 }]);

  const [first, second, fourth] = [
    line(1, "customer.tell", "acme"),
    line(2, "customer.count", "acme"),
    line(4, "customer.tell", "birch"),
  ];
  assert.deepEqual((await ask(["jobs"], many)).lines, [fourth, second, first, help]);
  assert.deepEqual((await ask(["jobs", "--workspace=acme"], many)).lines, [second, first, help]);
  assert.deepEqual((await ask(["jobs", "--workspace=acme", "--name=customer.tell"], many)).lines, [first, help]);
  const { lines } = await ask(["jobs", "--name=customer.count", "--json"], many);
  const listed = { id: idOf(2), name: "customer.count", code: "job.failed", since: "2026-12-01T08:00:00.000Z" };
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
  assert.deepEqual((await ask(["jobs"], many)).lines, ["No job has failed."]);
  assert.equal((await ask(["jobs", "--workspace=cedar"], many)).lines[0], "error workspace.not_found");
});

test("without its database, or with one of another release, both say so as every other command does", async (t) => {
  const { ask } = await desk(t);
  const other = await appAfter(t);
  for (const args of [["jobs"], ["jobs", "retry", idOf(1)]]) {
    const away = await ask(args, { APP__CORE__DATABASE_PORT: "1" });
    assert.deepEqual([away.status, away.lines[0]], [1, "error database.unavailable"], args.join(" "));
    const early = await ask(args, { APP__CORE__DATABASE_NAME: other.name });
    assert.deepEqual([early.status, early.lines[0]], [1, "error migration.not_applied"], args.join(" "));
  }
});

test("(S) a running app takes a job that was started again, for whom it ran before and with the rights of now", async (t) => {
  const { app, name, variables, ask, add, database } = await desk(t, (folder) => {
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "desk", version: "2027.1.3", type: "module" }));
    symlinkSync(packages, join(folder, "node_modules/@unpublished"));
    for (const name of ["access", "jobs"]) {
      mkdirSync(join(folder, name));
    }
    writeFileSync(
      join(folder, "access/roles.ts"),
      `import { allow, defineRole } from "@unpublished/sdk";
export const lead = defineRole("lead", { grants: [allow("customer.read")] });`,
    );
    writeFileSync(
      join(folder, "jobs/tell.ts"),
      `import { job, string } from "@unpublished/sdk";
export const tell = job("customer.tell", { input: { note: string() }, run({ job }) { console.log("ran " + job.id + " try " + job.try); } });`,
    );
  });
  const { stdout } = await startOnServer(app, variables, async () => {
    const { lines } = await ask(["member", "add", "--roles=lead", "--json"], { APP__CORE__ENVIRONMENT: "development" });
    const member = JSON.parse(lines[0] ?? "").result.member.replace("member:", "");
    const directory = await openDirectory({ ...setup, name, max: 1 });
    const [{ id: workspace } = assert.fail("There is no company.")] = await directory.list().finally(directory.close);
    const left = () =>
      database((open) =>
        open.read(workspace, ({ build, rows }) =>
          rows(build.selectFrom("sys_job").select(["state", "code"]).where("workspace_id", "=", workspace), {
            ...{ state: "text", code: "text" },
          }),
        ),
      );
    const until = async (isSo: (jobs: Awaited<ReturnType<typeof left>>) => boolean) => {
      for (const end = Date.now() + 10_000; !isSo(await left()); await pause(50)) {
        assert.ok(Date.now() < end, JSON.stringify(await left()));
      }
    };
    const asker = { kind: "member", member };
    await add(workspace, [{ id: 1, asker }]);
    assert.equal((await ask(["jobs", "retry", idOf(1)])).status, 0);
    await until((jobs) => jobs.length === 0);

    await add(workspace, [{ id: 2, asker }]);
    await database((open) =>
      open.transaction(workspace, async ({ build, run }) => {
        const suspended = build
          .updateTable("sys_member")
          .set({ state: "suspended" })
          .where("workspace_id", "=", workspace);
        assert.equal(await run(suspended.where("id", "=", member)), 1);
      }),
    );
    assert.equal((await ask(["jobs", "retry", idOf(2)])).status, 0);
    await until(([one]) => one?.state === "failed" && one.code === "auth.principal_inactive");
  });
  assert.deepEqual(
    stdout.split("\n").filter((line) => line.startsWith("ran ")),
    [`ran ${idOf(1)} try 1`],
  );
});
