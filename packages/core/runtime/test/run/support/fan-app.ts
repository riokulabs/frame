// An app whose jobs start others.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, started } from "../../support/app-with-rest.ts";
import { watchCommit } from "../../support/watch-commit.ts";
import { engine } from "../../support/watched-server.ts";

const files = {
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
  "features/fan.ts": `${watchCommit}
    import { allow, defineRole, id, integer, job, type JobDefinition, route, string } from "@unpublished/sdk";
    const rights = ["ticket.create", "ticket.read", "ticket.begin", "ticket.change", "ticket.saves"].map((right) => allow(right));
    export const clerk = defineRole("clerk", { grants: rights });
    export const robot = defineRole("robot", { grants: [allow("ticket.read")] });
    const calls: string[] = [];
    export const seen = route("GET /seen", { handle: () => calls });

    export const part = job("ticket.part", { input: { mark: string({ required: true }) }, run({ input }) { calls.push(input.mark); } });
    export const fan = job("ticket.fan", { runsAs: "robot", async run({ later, job }) {
      calls.push("fan " + job.try);
      if (process.env.ENDS) watchCommit(process.env.ENDS, "of a fan");
      for (const count of [1, 2, 3]) later(part, { mark: "of a fan " + count }, { after: "1 hour" });
      if (process.env.THROWS && job.try === 1) throw new Error("After it has started them.");
    } });
    // It changes a record too.
    export const change = job("ticket.change", { writes: ["ticket"], async run({ data, later }) {
      await data.ticket.create({ name: "by a job" });
      later(part, { mark: "of a change" }, { after: "1 hour" });
    } });
    const starting: () => JobDefinition<{ left: ReturnType<typeof integer> }> = () => steps as never;
    export const steps = job("ticket.steps", { input: { left: integer({ required: true }) }, run({ input: { left }, later }) {
      calls.push("step");
      if (left > 1) later(starting(), { left: left - 1 });
    } });
    export const narrow = job("ticket.narrow", { upTo: 1, run({ later }) {
      for (const mark of ["a", "b"]) later(part, { mark });
    } });
    export const wide = job("ticket.wide", { upTo: 50, run({ later }) { later(narrow, {}); } });
    // In its first try it hands on a record that nobody has, like one that has gone since the code read its list.
    export const gone = job("ticket.gone", { input: { ticket: id("ticket", { required: true }) }, runsAs: "robot", run() { calls.push("told"); } });
    const gives = async (data: any, later: any, count: number) => {
      const [first] = (await data.ticket.find({ limit: 1 })).records;
      later(gone, { ticket: count === 1 ? "019b0000-0000-7000-8000-0000000000ff" : first.id });
    };
    export const reads = job("ticket.reads", { async run({ data, later, job }) { await gives(data, later, job.try); } });
    export const saves = job("ticket.saves", { writes: ["ticket"], async run({ data, later, job }) {
      await data.ticket.create({ name: "saved" });
      await gives(data, later, job.try);
    } });
    // Without a role of its own. Its person can be suspended before it ends.
    export const sweep = job("ticket.sweep", { runsAs: "robot", run() { calls.push("swept"); } });
    export const waits = job("ticket.waits", { async run({ later }) {
      later(sweep, {});
      console.log("It waits.");
      await new Promise((goOn) => process.once("goOn" as never, goOn as never));
    } });
    const all = { fan, change, narrow, wide, reads, saves, waits };
    export const begin = route("POST /begin", {
      action: "ticket.begin", writes: [], body: { name: string({ required: true }) },
      handle({ body: { name }, later }) {
        if (name === "steps") later(steps, { left: 40 });
        else later(all[name as keyof typeof all], {});
      },
    });`,
};

export async function fanDesk(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const app = await started(t, undefined, { ...more, ENGINE: engine }, files);
  const { database, workspace, send } = app;
  const member = await addMember(database, workspace, { user: ana, roles: ["clerk"], known: ["clerk", "robot"] });
  const begin = async (name: string) => {
    assert.equal((await send("POST", "/begin", { as: ana, body: { name } })).status, 204, app.output.stderr);
  };
  const left = () =>
    database.read(workspace, async ({ build, rows }) => {
      const own = (table: string) => build.selectFrom(table).where("workspace_id", "=", workspace);
      const jobs = await rows(own("sys_job").select(["name", "state", "code", "request"]).orderBy("name"), {
        ...{ name: "text", state: "text", code: "text", request: "text" },
      });
      const counts = await rows(own("sys_job_count").select("count"), { count: "integer" });
      return {
        jobs: jobs.map(({ name, state, code }) => [name, state, code]),
        requests: new Set(jobs.map(({ request }) => request)).size,
        counts: counts.map(({ count }) => Number(count)),
      };
    });
  const until = async (isSo: (now: Awaited<ReturnType<typeof left>>) => boolean) => {
    for (const end = Date.now() + 15_000; ; await pause(20)) {
      const now = await left();
      if (isSo(now)) {
        return now;
      }
      assert.ok(Date.now() < end, JSON.stringify({ now, said: app.output.stderr }));
    }
  };
  /** What does not begin before its time is due now, and for one that runs, its process has said nothing for too long. */
  const makeDue = (state: "later" | "running") =>
    database.transaction(workspace, async ({ build, run }) => {
      const at = stored("datetime", "2026-01-01T00:00:00Z");
      await run(
        build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspace).where("state", "=", state),
      );
    });
  const setState = (state: string) =>
    database.transaction(workspace, async ({ build, run }) => {
      const one = build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspace);
      assert.equal(await run(one.where("id", "=", member)), 1);
    });
  const calls = async () => (await send("GET", "/seen", { as: ana })).json as string[];
  return { ...app, setState, member, begin, left, until, makeDue, calls };
}
/** What is left of a fan that has come to its end. */
export const three = { jobs: Array(3).fill(["ticket.part", "later", null]), requests: 1, counts: [3] };
