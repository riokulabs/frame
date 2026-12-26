// Work at fixed times in a started app, with several servers, and with a release that does not have it any more.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { planOf } from "../../src/run/schedules.ts";
import { ana, started } from "../support/app-with-rest.ts";
import { freePort } from "../support/started-app.ts";

const roles = `import { allow, defineRole, every, job } from "@unpublished/sdk";
  export const clerk = defineRole("clerk", { grants: ["ticket.create", "ticket.read"].map((right) => allow(right)) });
  export const robot = defineRole("robot", { grants: [allow("ticket.sweep"), allow("ticket.create"), allow("ticket.read")] });`;
const files = {
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
  "features/sweep.ts": `${roles}
    export const part = job("ticket.part", { runsAs: "robot", run() {} });
    export const sweep = every("day at 08:00", "ticket.sweep", { runsAs: "robot", writes: ["ticket"], async run({ data, due, later, job, ...others }) {
      if (process.env.DIES) process.exit(1);
      await data.ticket.create({ name: [job.try, due.first, due.last, "input" in others].join(" ") });
      later(part, {}, { after: "1 hour" });
    } });
    export const look = every(["month on the last day at 23:00", "6 hours"], "ticket.look", { runsAs: "robot", zone: "Europe/Berlin", async run({ data, due, job }) {
      console.log("looked at " + (await data.ticket.count()) + " in try " + job.try + " for " + due.first);
      if (job.try === 1) throw new Error("Not yet.");
      await new Promise((goOn) => process.once("goOn" as never, goOn as never));
      console.log("ended");
    } });`,
};

async function desk(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const app = await started(t, undefined, more, files);
  const { database, workspace } = app;
  await addMember(database, workspace, { user: ana, roles: ["clerk"], known: ["clerk", "robot"] });
  const own = async (table: string, columns: readonly string[]) =>
    database.read(workspace, ({ build, rows }) =>
      rows(
        build.selectFrom(table).select(columns).where("workspace_id", "=", workspace),
        Object.fromEntries(columns.map((column) => [column, column === "left_out" ? "integer" : "text"])),
      ),
    );
  const names = async () => (await app.rows()).tickets.map(({ name }) => name);
  const until = async <T>(what: () => Promise<T>, isSo: (found: T) => boolean) => {
    for (const end = Date.now() + 14_000; ; await pause(25)) {
      const found = await what();
      if (isSo(found)) {
        return found;
      }
      assert.ok(Date.now() < end, JSON.stringify({ found, said: app.output }));
    }
  };
  /** This time has passed now. */
  const makeDue = (name: string, moment: string) =>
    database.transaction(workspace, async ({ build, run }) => {
      const next = stored("datetime", moment);
      const row = build.updateTable("sys_schedule").set({ next }).where("workspace_id", "=", workspace);
      assert.equal(await run(row.where("name", "=", name)), 1);
    });
  const beside = async (changed: Readonly<Record<string, string>> = {}) =>
    app.start({ ...changed, APP__CORE__PORT: String(await freePort()) });
  return { ...app, own, names, until, makeDue, beside };
}
const yesterday = () => `${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}T08:00:00.000Z`;

test("(S) three servers make one run, and if the one that has it dies, another one runs it for the same times", async (t) => {
  // Only the first process dies in its code, so it has to be the one that takes the job.
  const { until, own, names, makeDue, beside, database, workspace, ended } = await desk(t, { DIES: "yes" });
  const first = yesterday();
  await until(
    () => own("sys_schedule", ["name"]),
    (rows) => rows.length === 2,
  );
  await makeDue("ticket.sweep", first);
  await ended;
  const states = await own("sys_job", ["name", "state"]);
  assert.deepEqual(
    states.map(({ name, state }) => [name, state]),
    [["ticket.sweep", "running"]],
  );
  await Promise.all([beside({ DIES: "" }), beside({ DIES: "" }), beside({ DIES: "" })]);
  await database.transaction(workspace, async ({ build, run }) => {
    const at = stored("datetime", "2026-01-01T00:00:00Z");
    await run(build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspace));
  });
  await until(names, (found) => found.length > 0);
  await pause(1_500);
  const today = `${new Date().toISOString().slice(0, 10)}T08:00:00.000Z`;
  const last = Date.parse(today) <= Date.now() ? today : first;
  assert.deepEqual(await names(), [`2 ${first} ${last} false`]);
  // The history names it, and what it starts counts from this run on.
  const history = await own("sys_commit", ["action", "cause"]);
  assert.deepEqual(
    history.filter(({ cause }) => cause === "job").map(({ action }) => action),
    ["ticket.sweep"],
  );
  const [part] = await own("sys_job", ["name", "request"]);
  const [count] = await own("sys_job_count", ["request"]);
  assert.deepEqual([part?.name, part?.request], ["ticket.part", count?.request]);
});

test("(S) work that only reads and fails is tried again for the same times, and what comes due meanwhile is left out", async (t) => {
  const { until, own, makeDue, output, tell } = await desk(t);
  await until(
    () => own("sys_schedule", ["name"]),
    (rows) => rows.length === 2,
  );
  // The last one before now, so nothing else has passed since.
  const passed = new Date(Math.floor(Date.now() / 21_600_000) * 21_600_000).toISOString();
  await makeDue("ticket.look", passed);
  await until(
    async () => output.stdout,
    (text) => text.includes("in try 1"),
  );
  await makeDue("ticket.look", passed);
  // The second try waits until then, or it could be over before anybody looks.
  const [row] = await until(
    async () => (await own("sys_schedule", ["name", "left_out"])).filter(({ name }) => name === "ticket.look"),
    ([one]) => Number(one?.["left_out"]) > 0,
  );
  assert.equal(Number(row?.["left_out"]), 1);
  await until(
    async () => output.stdout,
    (text) => text.includes("in try 2"),
  );
  tell("goOn");
  await until(
    async () => output.stdout,
    (text) => text.includes("ended"),
  );
  const looked = [1, 2].map((count) => `looked at 0 in try ${count} for ${passed}`);
  assert.deepEqual(
    output.stdout.split("\n").filter((line) => line.startsWith("looked")),
    looked,
  );
  assert.doesNotMatch(output.stderr, /has failed/u);
});

test("(S) a job from before that has the name of work at fixed times runs none of its code, whatever its input says", async (t) => {
  const { until, own, names, output, database, workspace } = await desk(t);
  await database.transaction(workspace, async ({ build, run }) => {
    const at = stored("datetime", "2026-01-01T00:00:00Z");
    const row = {
      ...{ workspace_id: workspace, state: "waiting", at, first_due: at, request: "r1", try: 0, lost: 0, form: 1 },
      asker: stored("json", { kind: "member", member: "019b0000-0000-7000-8000-0000000000aa" }),
    };
    const inputs = [{ invoice: "1" }, { first: "tomorrow", last: "today" }];
    const rows = ["ticket.sweep", "ticket.look"].flatMap((name, place) =>
      inputs.map((input, index) => ({
        ...{ ...row, name, id: `019b0000-0000-7000-8000-00000000000${place * 2 + index + 1}` },
        input: stored("json", input),
      })),
    );
    await run(build.insertInto("sys_job").values(rows));
  });
  const jobs = () => own("sys_job", ["name", "state", "code"]);
  const failed = await until(jobs, (rows) => rows.length === 4 && rows.every(({ state }) => state === "failed"));
  assert.deepEqual(new Set(failed.map(({ code }) => code)), new Set(["input.invalid"]));
  assert.deepEqual([await names(), output.stdout.includes("looked")], [[], false]);
});

test("(S) a server without places has no plan, a stop takes it away, and a release without the work ends it, also without any job", async (t) => {
  const { until, own, tell, ended, beside, folder, hasSent } = await desk(t, { APP__CORE__JOB_PLACES: "0" });
  const plans = async () => (await own("sys_schedule", ["name"])).length;
  await pause(1_000);
  assert.equal(await plans(), 0);
  // What a server says of itself in its row, so that others know whether it can decide.
  const says = (times: string[], zone: string) => ({ says: JSON.stringify({ times, zone }) });
  const jobs = new Map([
    [
      "ticket.look",
      { name: "ticket.look", schedule: says(["6 hours", "month on the last day at 23:00"], "Europe/Berlin") },
    ],
    ["ticket.sweep", { name: "ticket.sweep", schedule: says(["day at 08:00"], "UTC") }],
  ]);
  const { id } = planOf({ jobs } as never, "unknown");
  assert.equal(hasSent(id), false);
  const second = await beside({ APP__CORE__JOB_PLACES: "2" });
  await until(plans, (count) => count === 2);
  assert.equal(hasSent(id), true);
  /** How many of them the release that decides has. */
  const kept = async () => (await own("sys_schedule", ["gone_at"])).filter((row) => row["gone_at"] === null).length;
  assert.equal(await kept(), 2);
  second.tell("SIGTERM");
  await second.ended;
  // The next release has neither a job nor work at fixed times.
  writeFileSync(
    join(folder, "features/sweep.ts"),
    roles.replace(", every, job", "").replace('allow("ticket.sweep"), ', ""),
  );
  const third = await beside({ APP__CORE__JOB_PLACES: "2" });
  await until(kept, (count) => count === 0);
  assert.equal(await plans(), 2);
  third.tell("SIGTERM");
  await third.ended;
  tell("SIGTERM");
  await ended;
});
