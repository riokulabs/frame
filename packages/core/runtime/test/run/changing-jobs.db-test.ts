// Jobs with `writes` in a started app: what they change is saved once, with their end, whatever happens to the process.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, kim, started } from "../support/app-with-rest.ts";
import { engine } from "../support/watched-server.ts";

const files = {
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [{ id: "fld_invoice_number", name: "number", type: "string", required: true, personal: false }],
  },
  "features/tally.ts": `import { Socket } from "node:net";
    import { allow, defineRole, id, job, refuse, route, string } from "@unpublished/sdk";
    const rights = ["invoice.create", "invoice.read", "invoice.tally", "invoice.order"].map((right) => allow(right));
    export const clerk = defineRole("clerk", { grants: rights });
    export const orderer = defineRole("orderer", { grants: [allow("invoice.order"), allow("invoice.read")] });
    export const robot = defineRole("robot", { grants: [allow("invoice.audit"), allow("invoice.read")] });

    // The connection that has sent the record of the job. Its COMMIT is where the process ends, or hears nothing more.
    function watchCommit(end: string) {
      const own = new WeakSet<Socket>();
      const write = Socket.prototype.write as (this: Socket, ...given: unknown[]) => boolean;
      const watched = function (this: Socket, ...given: unknown[]) {
        const sent = Buffer.from(given[0] as Buffer);
        if (sent.includes("by a job")) own.add(this);
        if (!own.has(this) || !/COMMIT(?!T)/.test(sent.toString("latin1"))) return write.apply(this, given);
        if (end === "before") process.exit(1);
        const { emit } = this;
        // The first answer of MariaDB only says that it has prepared the statement.
        let answers = process.env.ENGINE === "mariadb" ? 2 : 1;
        this.emit = ((name: string, ...more: unknown[]) => {
          if (name !== "data" || --answers > 0) return emit.call(this, name, ...more);
          if (end === "after") process.exit(1);
          this.destroy();
          return true;
        }) as typeof emit;
        Socket.prototype.write = write as typeof Socket.prototype.write;
        return write.apply(this, given);
      };
      Socket.prototype.write = watched as typeof Socket.prototype.write;
    }

    export const tally = job("invoice.tally", {
      input: { how: string({ required: true }), invoice: id("invoice") },
      writes: ["invoice"],
      async run({ input, data, job }) {
        if (process.env.ENDS) watchCommit(process.env.ENDS);
        const { id: made } = await data.invoice!.create({ number: "by a job" });
        const others = data as unknown as { ticket: { create(values: object): Promise<unknown> } };
        switch (input.how) {
          case "caught": await others.ticket.create({ name: "Door" }).catch(() => {}); break;
          case "gives up": return job.giveUp("Enough.");
          case "refuses": return refuse("Not this one.");
          case "throws": throw new Error("The other side is down.");
          case "hidden": await data.invoice!.get("019b0000-0000-7000-8000-0000000000ff"); break;
          case "old": await data.invoice!.update(made, { number: "newer" }, { version: 7 }); break;
        }
      },
    });
    export const audit = job("invoice.audit", { runsAs: "robot", writes: ["invoice"], async run({ data }) {
      await data.invoice!.create({ number: "by a job" });
    } });
    const all = { tally, audit };
    export const order = route("POST /order", {
      action: "invoice.order", writes: [], body: { how: string({ required: true }), invoice: id("invoice") },
      handle({ body, later }) {
        if (body.how === "audit") later(all.audit, {});
        else later(all.tally, { how: body.how, ...(body.invoice && { invoice: body.invoice }) });
      },
    });`,
};
const known = ["agent", "clerk", "guest", "lead", "orderer", "robot"];

async function desk(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const app = await started(t, undefined, { ...more, ENGINE: engine }, files);
  const { database, workspace, send } = app;
  const member = await addMember(database, workspace, { user: ana, roles: ["clerk"], known });
  await addMember(database, workspace, { user: kim, roles: ["orderer"], known });
  const order = async (how: string, as: string = ana) => {
    const { status, json } = await send("POST", "/order", { as, body: { how } });
    assert.equal(status, 204, JSON.stringify(json));
  };
  /** The jobs that are left, how many records jobs have made, and the entries of jobs in the history. */
  const left = () =>
    database.read(workspace, async ({ build, rows }) => {
      const jobs = build.selectFrom("sys_job").select(["state", "code"]).where("workspace_id", "=", workspace);
      const made = build.selectFrom("invoice").select("number").where("workspace_id", "=", workspace);
      const history = build
        .selectFrom("sys_commit")
        .select(["action", "member"])
        .where("workspace_id", "=", workspace)
        .where("cause", "=", "job");
      return {
        jobs: (await rows(jobs, { state: "text", code: "text" })).map(({ state, code }) => [state, code]),
        made: (await rows(made, { number: "text" })).length,
        history: (await rows(history, { action: "text", member: "id" })).map((row) => [row.action, row.member]),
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
  /** Its process has said nothing for too long. */
  const makeLost = () =>
    database.transaction(workspace, async ({ build, run }) => {
      const at = stored("datetime", "2026-01-01T00:00:00Z");
      const running = build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspace);
      await run(running.where("state", "=", "running"));
    });
  const once = { jobs: [], made: 1, history: [["invoice.tally", member]] };
  return { ...app, member, order, left, until, makeLost, once };
}

test("(S) a process that ends right before the change is saved, or right after, leaves it there once", async (t) => {
  const before = await desk(t, { ENDS: "before" });
  await before.order("tells");
  await before.ended;
  assert.deepEqual(await before.left(), { jobs: [["running", null]], made: 0, history: [] });
  await before.start({ ENDS: undefined });
  await before.makeLost();
  assert.deepEqual(await before.until(({ jobs }) => jobs.length === 0), before.once);

  const after = await desk(t, { ENDS: "after" });
  await after.order("tells");
  await after.ended;
  assert.deepEqual(await after.left(), after.once);
});

test("(S) if nobody hears whether the change was saved, the row says so: nothing runs again, and no job was lost", async (t) => {
  const { order, until, left, once, output } = await desk(t, { ENDS: "unheard" });
  await order("tells");
  await until(({ jobs, made }) => jobs.length === 0 && made === 1);
  // The action says that nobody knows. The job must not say that it has failed: somebody could do the work once more by hand.
  for (const end = Date.now() + 10_000; !output.stderr.includes("The action invoice.tally"); await pause(20)) {
    assert.ok(Date.now() < end, output.stderr);
  }
  await pause(500);
  assert.deepEqual(await left(), once);
  assert.doesNotMatch(output.stderr, /lost|The job invoice\.tally/u);
});

test("(S) a process whose job went to another one while it began to save saves nothing, and says nothing", async (t) => {
  const { order, left, holdAt, database, workspace, output, send } = await desk(t);
  const held = holdAt("delete from");
  await order("tells");
  const letGo = await held;
  const token = "019b0000-0000-7000-8000-0000000000ee";
  await database.transaction(workspace, async ({ build, run }) => {
    assert.equal(await run(build.updateTable("sys_job").set({ token }).where("workspace_id", "=", workspace)), 1);
  });
  const said = output.stderr;
  letGo();
  assert.equal((await send("GET", "/api/v1/invoices", { as: ana })).status, 200);
  await pause(300);
  assert.deepEqual(await left(), { jobs: [["running", null]], made: 0, history: [] });
  assert.equal(output.stderr, said);
});

test("(S) nothing is saved of a job that is refused or fails, and only what can go better is tried again", async (t) => {
  const { order, until, database, workspace, send } = await desk(t);
  const table: readonly [how: string, state: string, code: string, as?: string][] = [
    ["caught", "later", "action.undeclared"],
    ["gives up", "failed", "job.given_up"],
    ["refuses", "failed", "action.refused"],
    ["throws", "later", "job.failed"],
    ["hidden", "failed", "data.not_found"],
    ["old", "later", "data.version_conflict"],
    // Kim may start the job, and may not do what it does.
    ["tells", "failed", "access.denied", kim],
  ];
  for (const [how, state, code, as] of table) {
    await order(how, as);
    const found = await until(({ jobs }) => jobs.some(([, one]) => one !== null));
    assert.deepEqual(found, { jobs: [[state, code]], made: 0, history: [] }, how);
    await database.transaction(workspace, ({ build, run }) =>
      run(build.deleteFrom("sys_job").where("workspace_id", "=", workspace)),
    );
  }
  for (const path of ["/api/v1/invoices/tally", "/api/v1/invoice/tally", "/invoice.tally"]) {
    assert.equal((await send("POST", path, { as: ana, body: { how: "tells" } })).status, 404, path);
  }
  // With `runsAs`, the right of the role counts, and nobody stands in the history.
  await order("audit", kim);
  const audited = await until(({ jobs, made }) => jobs.length === 0 && made > 0);
  assert.deepEqual(audited, { jobs: [], made: 1, history: [["invoice.audit", null]] });
});
