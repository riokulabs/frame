// `state` on each server: the real program asks the app that runs in its folder, or looks at the database itself.
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openDatabase, openDirectory, stored } from "@unpublished/database";
import { addressOf, appAfter, engine, setup } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";
import { startOnServer } from "./support/starting.ts";

const secret = "s3cret";
const sockets = (app: string) => readdirSync(join(app, ".run")).filter((name) => /^[0-9a-f]{8}\.sock$/u.test(name));
const id = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;

test("(S) it says how the running app is: a job that nobody takes, and work at fixed times that failed, until both are over", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = addressOf(name);
  const ask = (...args: string[]) => runBeside(app, ["state", ...args], variables);
  const heard: string[] = [];
  const ended = await startOnServer(app, variables, async () => {
    const [socket = ""] = sockets(app);
    const well = await ask();
    assert.deepEqual(
      [well.status, well.stdout.split("\n")],
      [
        0,
        [
          `Release 2027.1.3, ${socket}: ok`,
          "  database: ok, since before the start",
          "  jobs: ok, since before the start, 0 failed in the last 24 hours",
          "  log: ok, since before the start",
          "  numbers: ok, since before the start, off",
          "Not looked at: what a saved change survives.",
          "",
        ],
      ],
    );
    const directory = await openDirectory({ ...setup, name });
    const [company] = await directory.list().finally(directory.close);
    assert.ok(company);
    const database = await openDatabase({ ...setup, name, max: 1 });
    try {
      const at = stored("datetime", "2026-01-01T08:00:00Z");
      const job = {
        ...{ workspace_id: company.id, at, first_due: at, request: "r1", try: 1, lost: 0, form: 1 },
        ...{ input: stored("json", { note: secret }), asker: stored("json", { kind: "member", member: secret }) },
      };
      const schedule = { workspace_id: company.id, name: "invoice.find", says: "x", left_out: 0, run: id(2) };
      await database.transaction(company.id, async ({ build, run }) => {
        // This app has no jobs, so nobody takes the first one.
        await run(build.insertInto("sys_job").values({ ...job, id: id(1), name: "a.job", state: "waiting" }));
        const failed = { ...job, id: id(2), name: "invoice.find", state: "failed", code: "job.failed" };
        await run(build.insertInto("sys_job").values(failed));
        await run(
          build.insertInto("sys_schedule").values({ ...schedule, next: stored("datetime", "2099-01-01T08:00:00Z") }),
        );
      });
      const bad = await ask();
      heard.push(bad.stdout);
      assert.equal(bad.status, 1);
      assert.match(
        bad.stdout,
        /^ {2}jobs: problem, since 2\S+, the oldest is due for \d+ seconds, 0 failed in the last 24 hours\n {4}Fix: /mu,
      );
      assert.match(
        bad.stdout,
        /^ {4}invoice\.find fails since 2026-01-01T08:00:00\.000Z in 1 workspace: job\.failed$/mu,
      );
      const { stdout, status } = await ask("--json");
      heard.push(stdout);
      const { ok, result, problems } = JSON.parse(stdout);
      const [one] = result.states;
      assert.deepEqual([status, ok, problems, result.states.length], [1, false, [], 1]);
      assert.deepEqual(
        [one.socket, one.status, one.database, one.jobs.schedules.length],
        [socket, "problem", { status: "ok", engine }, 1],
      );
      assert.ok(![secret, company.id, company.name].some((word) => heard.join("").includes(word)), heard.join(""));
      await database.transaction(company.id, ({ build, run }) =>
        run(build.deleteFrom("sys_job").where("workspace_id", "=", company.id)),
      );
      assert.equal((await ask()).status, 0, "both are over");
    } finally {
      await database.close();
    }
  });
  assert.equal(ended.code, 0, ended.stderr);
  assert.deepEqual(sockets(app), [], "a stop takes the socket away");
});

test("(S) without a running app it looks at the database itself, runs no code, and never says that all is well", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const loaded = join(app, "loaded");
  const code = `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(loaded)}, ""); throw new Error("loaded");`;
  writeFileSync(join(app, "node_modules/survey/index.js"), code);
  const { APP__CORE__DATABASE_HOST: host = "", ...others } = addressOf(name);
  const variables = { ...others, APP__CORE__DATABASE_HOST: host };
  const own = await runBeside(app, ["state"], variables);
  assert.deepEqual(
    [own.status, own.stdout.split("\n").slice(0, 3)],
    [1, ["No app runs here: unknown", "  database: ok", "  jobs: unknown"]],
  );
  const away = await runBeside(app, ["state", "--json"], { ...variables, APP__CORE__DATABASE_PORT: "1" });
  const [found] = JSON.parse(away.stdout).result.states;
  assert.deepEqual(
    [away.status, found.status, found.database.code, found.socket],
    [1, "problem", "database.unavailable", undefined],
  );
  const many = { APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: "nowhere" };
  const noList = await runBeside(app, ["state", "--json"], { ...variables, ...many });
  const [ofMany] = JSON.parse(noList.stdout).result.states;
  assert.deepEqual([noList.status, ofMany.database.status], [1, "problem"], "the list of companies is looked at too");
  const missing = await runBeside(app, ["state"], others);
  assert.deepEqual([missing.status, missing.stdout.split("\n", 1)], [1, ["error settings.missing"]]);
  assert.match(missing.stdout, /databaseHost/u);
  assert.ok(!existsSync(loaded), "no code of a plugin runs");

  // Something has a socket there, and does not answer as an app does.
  mkdirSync(join(app, ".run"), { recursive: true, mode: 0o700 });
  const other = createServer((socket) => socket.on("error", () => {}).end("hello")).listen(
    join(app, ".run/0a1b2c3d.sock"),
  );
  t.after(() => other.close());
  await once(other, "listening");
  const strange = await runBeside(app, ["state"], variables);
  assert.deepEqual(
    [strange.status, strange.stdout.split("\n").slice(0, 2)],
    [1, ["0a1b2c3d.sock: unknown", "  This process does not answer. It hangs, or it is no app."]],
  );
});

test("(S) an app whose .run leads elsewhere starts all the same, says that nobody can ask it, and so does the command", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));
  t.after(() => rmSync(elsewhere, { recursive: true }));
  symlinkSync(elsewhere, join(app, ".run"));
  const variables = addressOf(name);
  const ended = await startOnServer(app, variables, async () => {
    const { status, stdout } = await runBeside(app, ["state"], variables);
    assert.equal(status, 1);
    assert.match(
      stdout,
      /^An app that runs here could not be asked: .+\nLooked at from here: unknown\n {2}database: ok\n/u,
    );
    assert.doesNotMatch(stdout, /No app runs/u);
  });
  assert.equal(ended.code, 0);
  assert.match(ended.stdout, /"event":"state\.no_socket"/u);
  assert.deepEqual(readdirSync(elsewhere), []);
});
