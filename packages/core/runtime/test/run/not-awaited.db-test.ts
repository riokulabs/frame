// A promise in a request that nobody waited for ends this request at most, and never the app. The app runs in a process
// of its own here: in that of a test, the test runner hears of such a promise too.
import assert from "node:assert/strict";
import { request } from "node:http";
import { type TestContext, test } from "node:test";
import { ana, joined, started } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";

/** `lost` begins something of its kind, and `late` gives what it became. Both go on only when it has failed. */
const helpers = `
  const turn = () => new Promise((goOn) => setImmediate(goOn));
  const nobody = "019b0000-0000-7000-8000-0000000000ff";
  const nameOf = async (tickets: any, over: () => void) => {
    try { return (await tickets.get(nobody)).name; } finally { over(); } };
  const broken = async (over: () => void) => { await turn(); over(); return (undefined as any).name; };
  export const kinds: Record<string, (tickets: any, over: () => void) => Promise<unknown>> = {
    helper: nameOf,
    then: (tickets, over) => tickets.get(nobody).finally(over).then((ticket: any) => ticket.name),
    mistake: (_, over) => broken(over),
  };
  async function begun(kind: string, tickets: any) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const it = kinds[kind]!(tickets, resolve);
    await promise;
    await turn();
    return { it };
  }
  export async function lost(kind: string, tickets: any) { await begun(kind, tickets); }
  export async function late(kind: string, tickets: any) { return (await begun(kind, tickets)).it; }`;
const files = {
  "lib/kinds.ts": helpers,
  "routes/tickets.ts": `import { route } from "@unpublished/sdk"; import { kinds, lost, late } from "../lib/kinds.ts";
    const each = (address: string, code: (kind: string, tickets: any) => Promise<unknown>) =>
      Object.keys(kinds).map((kind) => route(\`GET /\${address}/\${kind}\` as "GET /x", {
        handle: ({ data }) => code(kind, data.ticket) }));
    export const [lost1, lost2, lost3] = each("lost", async (kind, tickets) => (await lost(kind, tickets), ["done"]));
    export const [late1, late2, late3] = each("late", late);
    export const caught = route("GET /caught", { handle: ({ data }) => late("mistake", data).catch(() => ["caught"]) });
    export const timer = route("GET /timer", { handle: () => (setTimeout(() => { throw new Error("thrown"); }, 1), ["sent"]) });
    let marks = 0;
    export const mark = route("GET /mark", { handle: () => (console.error("mark " + (marks += 1)), ["marked"]) });
    process.once("outside" as never, () => void Promise.reject(new Error("of no request")));`,
  "actions/ticket.ts": `import { defineAction } from "@unpublished/sdk"; import { lost, late } from "../lib/kinds.ts";
    const about = { summary: "A test", input: {}, output: {}, risk: "low", writes: ["ticket"] } as any;
    const action = (name: string, code: (tickets: any) => Promise<unknown>) => defineAction(\`ticket.\${name}\`, { ...about,
      async run(ctx: any) { await ctx.data.ticket.create({ name }); await code(ctx.data.ticket); return {}; } });
    export const helper = action("helper", (tickets) => lost("helper", tickets));
    export const then = action("then", (tickets) => lost("then", tickets));
    export const mistake = action("mistake", (tickets) => lost("mistake", tickets));
    export const caught = action("caught", (tickets) => late("mistake", tickets).catch(() => {}));
    export const [hooked, optional, both, asks] = ["hooked", "optional", "both", "asks"].map((name) => action(name, async () => {}));
    export const later = action("later", async () => { process.emit("acting" as never); await new Promise(setImmediate); });
    export const left = action("left", async () => { console.log("waiting");
      await new Promise((goOn) => process.once("goOn" as never, goOn));
      process.emit("acting" as never); await new Promise(setImmediate); console.log("ended"); });
    export const outer = defineAction("ticket.outer", { ...about, writes: [], calls: ["ticket.hooked"],
      async run(ctx: any) { await ctx.run("ticket.hooked", {}); return {}; } });
    export const fault = action("fault", async () => {
      console.log("waiting"); await new Promise((goOn) => process.once("goOn" as never, goOn)); throw new Error("fault"); });`,
  "hooks/ticket.ts": `import { refuse } from "@unpublished/sdk"; import { lost, late } from "../lib/kinds.ts";
    const before = (name: string, run: (ctx: any, call: any) => unknown, more = {}) => (
      { kind: "hook", id: \`app.\${name}\`, on: \`ticket.\${name}\`, at: "before", run, ...more });
    const forgets = () => lost("mistake", undefined);
    export const [hooked, create] = ["hooked", "create"].map((name) => before(name, forgets));
    export const optional = before("optional", forgets, { optional: true });
    export const caught = before("caught", () => late("mistake", undefined).catch(() => {}));
    const check = async () => { await new Promise((goOn) => process.once("acting" as never, goOn)); throw new Error("no"); };
    export const [later, left] = ["later", "left"].map((name) => before(name, () => void check()));
    const both = (id: string, more = {}) => ({ ...before("both", forgets, more), id });
    export const [first, second] = [both("app.a", { optional: true }), both("app.b")];
    const asking = async (ctx: any) => { await ctx.data.ticket.find({}); refuse("No."); };
    export const asks = before("asks", (ctx) => void asking(ctx));`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["create", "read", "helper", "then", "mistake", "caught", "hooked", "optional", "both", "asks", "later", "left", "outer",
      "fault"];
    export const agent = defineRole("agent", { grants: all.map((right) => allow(\`ticket.\${right}\`)) });`,
};

async function desk(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  await joined(app.database, app.workspace, ana, "agent");
  let read = 0;
  let marks = 0;
  /** The status and the code, and what the app wrote since the last time about promises that nobody waited for. */
  const ask = async (method: string, path: string) => {
    const { status, json } = await app.send(method, path, { as: ana });
    // The entry stands before what a later request writes at the same place.
    marks += 1;
    await app.send("GET", "/mark", { as: ana });
    await app.said(`mark ${marks}\n`, "stderr");
    const told = app.output.stderr.slice(read);
    read = app.output.stderr.length;
    const said = [...told.matchAll(/^(\w+) app\.not_awaited\n {2}In the request [0-9a-f]{32}, (.*)$/gmu)];
    return [status, json?.code ?? json, ...said.map(([, level, text]) => `${level}: ${text}`)];
  };
  return { ...app, ask };
}
const forgot = (what: string, ending: string) => `${what} did not wait for a promise that was rejected${ending}.`;

test("a route goes on after a promise that nobody waited for, and the log names it once", async (t) => {
  const { ask } = await desk(t);
  for (const [kind, status, code, entry] of [
    ["helper", 404, "data.not_found", "warning: %: data.not_found"],
    ["then", 404, "data.not_found", "warning: %: data.not_found"],
    ["mistake", 500, "system.unexpected", "error: %"],
  ] as const) {
    const [level, ending] = entry.split("%") as [string, string];
    assert.deepEqual(await ask("GET", `/lost/${kind}`), [
      ...[200, ["done"]],
      `${level}${forgot(`the route GET /lost/${kind}`, ending)}`,
    ]);
    assert.deepEqual(await ask("GET", `/late/${kind}`), [status, code], "with an await, only later");
  }
  assert.deepEqual(await ask("GET", "/caught"), [200, ["caught"]]);
});

test("an action saves nothing after a promise that nobody waited for, unless it was rejected before it began", async (t) => {
  const { ask, rows } = await desk(t);
  const run = (name: string) => ask("POST", `/api/v1/tickets/${name}`);
  for (const name of ["helper", "then"]) {
    const entry = `warning: ${forgot(`the action ticket.${name}`, ": data.not_found")}`;
    assert.deepEqual(await run(name), [404, "data.not_found", entry]);
  }
  const mistake = [500, "action.failed", `error: ${forgot("the action ticket.mistake", "")}`];
  assert.deepEqual(await run("mistake"), mistake);
  assert.deepEqual((await rows()).tickets, []);
  assert.deepEqual((await run("caught")).length, 2, "caught a moment later");
  assert.deepEqual((await rows()).actions, ["ticket.caught"]);
});

test("(S) a check that a before hook forgot stops its action, whenever it says no before the action is saved", async (t) => {
  const { ask, send, rows } = await desk(t);
  for (const [path, action, hook] of [
    ["/hooked", "ticket.hooked", "app.hooked"],
    ["/later", "ticket.later", "app.later"],
    ["/outer", "ticket.hooked", "app.hooked"],
    ["", "ticket.create", "app.create"],
    ["/both", "ticket.both", "app.b"],
  ] as const) {
    const { status, json } = await send("POST", `/api/v1/tickets${path}`, {
      as: ana,
      body: path ? {} : { name: "No" },
    });
    assert.deepEqual([status, json.code, json.action, json.hook], [500, "action.hook_failed", action, hook], path);
  }
  // Its question still ran when the hook ended, and that has an answer of its own.
  assert.deepEqual((await ask("POST", "/api/v1/tickets/asks")).slice(0, 2), [500, "action.failed"]);
  assert.deepEqual((await rows()).tickets, []);
  const entry = `error: ${forgot("the hook app.optional of the action ticket.optional", "")}`;
  assert.deepEqual((await ask("POST", "/api/v1/tickets/optional")).slice(2), [entry]);
  assert.deepEqual((await rows()).actions, ["ticket.optional"]);
});

test("an action that fails after its caller has left stands in the log", async (t) => {
  const { port, said, tell } = await desk(t);
  const headers = { Authorization: `Bearer ${ana}` };
  const caller = request({ host: "127.0.0.1", port, method: "POST", path: "/api/v1/tickets/fault", headers });
  caller.on("error", () => {}).end();
  await said("waiting");
  caller.destroy();
  await get(port, "/.ready");
  tell("goOn");
  await said("The action ticket.fault had an error that nobody caught.", "stderr");
  assert.equal((await get(port, "/.ready")).status, 200);
});

test("(S) a caller who hangs up cannot get an action saved whose hook forgot its check", async (t) => {
  const { port, said, tell, ask, rows } = await desk(t);
  const headers = { Authorization: `Bearer ${ana}` };
  const caller = request({ host: "127.0.0.1", port, method: "POST", path: "/api/v1/tickets/left", headers });
  caller.on("error", () => {}).end();
  await said("waiting");
  caller.destroy();
  await get(port, "/.ready");
  tell("goOn");
  await said("ended");
  const entry = `error: ${forgot("the hook app.left of the action ticket.left", "")}`;
  assert.deepEqual(await ask("GET", "/caught"), [200, ["caught"], entry]);
  assert.deepEqual(await rows(), { tickets: [], actions: [] });
});

test("an exception in a request and a rejected promise of no request still stop the app", async (t) => {
  const { start, send, ended, tell } = await desk(t);
  await send("GET", "/lost/mistake", { as: ana });
  tell("outside");
  const stopped = await ended;
  assert.deepEqual([stopped.status, stopped.stderr.split("Nobody caught an error.").length], [1, 2]);
  const again = await start();
  assert.deepEqual((await send("GET", "/timer", { as: ana })).json, ["sent"]);
  assert.equal((await again.ended).status, 1);
});
