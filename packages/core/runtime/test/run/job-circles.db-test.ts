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
    const names = ["circle", "quiet", "hushed", "ping", "pong", "tree", "beside", "again", "start"];
    // These two only read. One of them catches the refusal, and throws something else.
    export const peek = job("invoice.peek", { run({ later }) { begun.push("peek"); later(poke, {}); } });
    export const poke: JobDefinition = job("invoice.poke", { run({ later }) {
      begun.push("poke");
      try { later(peek, {}); } catch { throw new Error("Something else."); }
    } });
    const rights = ["create", "read", ...names].map((name) => allow("invoice." + name));
    export const clerk = defineRole("clerk", { grants: rights });
    /** The name of each job whose code began, also of one that saved nothing. */
    const begun: string[] = [];
    export const seen = route("GET /begun", { handle: () => begun });

    // A job starts none itself. An action that it runs does.
    const next: Record<string, () => JobDefinition> = {
      circle: () => circle, quiet: () => quiet, hushed: () => hushed, ping: () => ping, pong: () => pong, peek: () => peek,
    };
    export const again = defineAction("invoice.again", {
      summary: "Starts a job", output: {}, risk: "low", writes: [],
      input: { name: string({ required: true }), level: integer() },
      async run({ later }, { name, level }) {
        if (name === "tree") for (const _ of [1, 2]) later(tree, { level: level ?? 0 });
        else {
          try { later(next[name]!() as never, {} as never); }
          catch (error) { if (name !== "quiet") throw error; }
        }
        return {};
      },
    });
    const starting = (own: string, name: string) => job("invoice." + own, {
      writes: ["invoice"], calls: ["invoice.again"],
      async run({ data, run }) {
        begun.push(own);
        await data.invoice!.create({ number: own });
        await run("invoice.again", { name }).catch((error) => { if (own !== "hushed") throw error; });
      },
    });
    export const circle = starting("circle", "circle");
    // In these two, the action or the job catches the refusal and goes on.
    export const quiet = starting("quiet", "quiet");
    export const hushed = starting("hushed", "hushed");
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
    const { made } = await left();
    const besideOf = (all: typeof made) => all.find(([number]) => number === "beside")?.[1] ?? 0;
    assert.equal((await send("POST", "/start", { as: ana, body: { name } })).status, 204);
    for (const end = Date.now() + 25_000; ; await pause(50)) {
      const now = await left();
      if (now.jobs.every(([, state]) => state === "failed") && besideOf(now.made) > besideOf(made)) {
        return now;
      }
      assert.ok(Date.now() < end, JSON.stringify({ now, said: output.stderr }));
    }
  };
  /** How often the code of this job began. */
  const begun = async (name: string) =>
    ((await send("GET", "/begun", { as: ana })).json as string[]).filter((one) => one === name).length;
  return { after, begun, output };
}

test("(S) a circle ends with the 33rd job of a name, whoever catches that: the 32nd fails at once with its change, and others go on", async (t) => {
  const { after, begun, output } = await desk(t);
  const names = ["circle", "quiet", "hushed"];
  for (const [index, name] of names.entries()) {
    const { jobs, made, history } = await after(name);
    const failed = names.slice(0, index + 1).map((one) => [`invoice.${one}`, "failed", "job.too_many", 1]);
    assert.deepEqual(jobs.toSorted(), failed.toSorted(), name);
    // The 32nd began, and what it had changed went with it.
    assert.deepEqual([await begun(name), made.find(([number]) => number === name)?.[1]], [32, 31], name);
    assert.equal(history, (index + 1) * 32); // With one of the job beside it.
    const said = new RegExp(
      `start the job invoice\\.${name} once more, in a chain that has had invoice\\.${name} 32 times`,
      "u",
    );
    assert.match(output.stderr, said);
  }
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

test("(S) two jobs that only read and start each other end as well, and the last one has failed at once", async (t) => {
  const { after, begun } = await desk(t);
  const { jobs } = await after("peek");
  assert.deepEqual(jobs, [["invoice.poke", "failed", "job.too_many", 1]]);
  assert.deepEqual([await begun("peek"), await begun("poke")], [32, 32]);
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
