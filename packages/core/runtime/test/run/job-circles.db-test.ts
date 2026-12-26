// Jobs that start each other in a started app: a circle ends by itself, and large work does not.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { ana, started } from "../support/app-with-rest.ts";

const files = {
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [{ id: "fld_invoice_number", name: "number", type: "string", required: true, personal: false }],
  },
  "features/circles.ts": `import { allow, defineAction, defineRole, integer, job, type JobDefinition, route, string } from "@unpublished/sdk";
    const names = ["circle", "ping", "pong", "tree", "beside", "again", "start"].map((name) => "invoice." + name);
    export const clerk = defineRole("clerk", { grants: ["invoice.create", "invoice.read", ...names].map((right) => allow(right)) });

    // A job starts none itself. An action that it runs does.
    const next: Record<string, () => JobDefinition> = { circle: () => circle, ping: () => ping, pong: () => pong };
    export const again = defineAction("invoice.again", {
      summary: "Starts a job", output: {}, risk: "low", writes: [],
      input: { name: string({ required: true }), level: integer() },
      async run({ later }, { name, level }) {
        if (name === "tree") for (const _ of [1, 2]) later(tree, { level: level ?? 0 });
        else later(next[name]!() as never, {} as never);
        return {};
      },
    });
    const starting = (own: string, name: string) => job("invoice." + own, {
      writes: ["invoice"], calls: ["invoice.again"],
      async run({ data, run }) {
        await data.invoice!.create({ number: own });
        await run("invoice.again", { name });
      },
    });
    export const circle = starting("circle", "circle");
    export const ping = starting("ping", "pong");
    export const pong = starting("pong", "ping");
    export const tree = job("invoice.tree", {
      input: { level: integer({ required: true }) }, writes: ["invoice"], calls: ["invoice.again"],
      async run({ input: { level }, data, run }) {
        await data.invoice!.create({ number: "tree" });
        if (level < 5) await run("invoice.again", { name: "tree", level: level + 1 });
      },
    });
    export const beside = job("invoice.beside", { writes: ["invoice"], async run({ data }) {
      await data.invoice!.create({ number: "beside" });
    } });
    export const start = route("POST /start", {
      action: "invoice.start", writes: [], body: { name: string({ required: true }) },
      handle({ body: { name }, later }) {
        if (name === "tree") later(tree, { level: 1 });
        else later(next[name]!() as never, {} as never);
        later(beside, {});
      },
    });`,
};

async function desk(t: TestContext) {
  const { database, workspace, send, output } = await started(t, undefined, {}, files);
  await addMember(database, workspace, { user: ana, roles: ["clerk"], known: ["agent", "clerk", "guest", "lead"] });
  const left = () =>
    database.read(workspace, async ({ build, rows }) => {
      const own = (table: string) => build.selectFrom(table).where("workspace_id", "=", workspace);
      const jobs = await rows(own("sys_job").select(["name", "state", "code", "try"]), {
        ...{ name: "text", state: "text", code: "text", try: "integer" },
      });
      const made = await rows(own("invoice").select("number").orderBy("number"), { number: "text" });
      const history = await rows(own("sys_commit").select("action").where("cause", "=", "job"), { action: "text" });
      const all = made.map(({ number }) => String(number));
      return {
        jobs: jobs.map(({ name, state, code, try: tries }) => [name, state, code, Number(tries)]),
        made: [...Map.groupBy(all, (one) => one)].map(([number, some]) => [number, some.length]),
        history: history.length,
      };
    });
  /** What is left once no job runs or waits any more. */
  const after = async (name: string) => {
    assert.equal((await send("POST", "/start", { as: ana, body: { name } })).status, 204);
    for (const end = Date.now() + 25_000; ; await pause(50)) {
      const now = await left();
      if (now.jobs.every(([, state]) => state === "failed") && now.made.some(([number]) => number === "beside")) {
        return now;
      }
      assert.ok(Date.now() < end, JSON.stringify({ now, said: output.stderr }));
    }
  };
  return { after, output };
}

test("(S) a circle ends with the 33rd job of a name: the 32nd has failed at once, with its change, and other jobs go on", async (t) => {
  const { after, output } = await desk(t);
  assert.deepEqual(await after("circle"), {
    jobs: [["invoice.circle", "failed", "job.too_many", 1]],
    made: [
      ["beside", 1],
      ["circle", 31],
    ],
    history: 32,
  });
  assert.match(output.stderr, /start the job invoice\.circle once more, in a chain that has had invoice\.circle 32 times/u);
});

test("(S) two jobs that start each other end too, and the log says which one was refused after which others", async (t) => {
  const { after, output } = await desk(t);
  assert.deepEqual(await after("ping"), {
    jobs: [["invoice.pong", "failed", "job.too_many", 1]],
    made: [
      ["beside", 1],
      ["ping", 32],
      ["pong", 31],
    ],
    history: 64,
  });
  assert.match(output.stderr, /start the job invoice\.ping once more.*invoice\.ping 32 times, invoice\.pong 32 times/u);
});

test("a tree of jobs with one name runs to its end", async (t) => {
  const { after } = await desk(t);
  // Five levels: 1, 2, 4, 8 and 16.
  assert.deepEqual(await after("tree"), {
    jobs: [],
    made: [
      ["beside", 1],
      ["tree", 31],
    ],
    history: 32,
  });
});
