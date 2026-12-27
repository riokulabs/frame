// A promise in a request that nobody waited for ends this request at most, and never the app. The app runs in a process
// of its own here: in that of a test, the test runner hears of such a promise too.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ana, joined, started } from "../support/app-with-rest.ts";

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
    // Two questions that are refused. Nobody waits for the first, and the code catches the second.
    export const forgets = route("GET /forgets", { handle: ({ data }) => {
      void data.ticket!.get("019b0000-0000-7000-8000-0000000000ff"); return ["done"]; } });
    export const catches = route("GET /catches", { handle: ({ data }) => {
      data.ticket!.get("019b0000-0000-7000-8000-0000000000ff").catch(() => {}); return ["done"]; } });
    export const works = route("GET /works", { handle: ({ data }) => { void data.ticket!.find({}); return ["done"]; } });
    // A timer of the app, which belongs to no request, asks for this one.
    const queue: (() => void)[] = [];
    setInterval(() => { for (const next of queue.splice(0)) next(); }, 5).unref();
    export const elsewhere = route("GET /elsewhere", { handle: ({ data }) => new Promise((goOn) => queue.push(() => {
      void data.ticket!.get("019b0000-0000-7000-8000-0000000000ff"); goOn(["done"]); })) });
    export const tooLate = route("GET /too-late", { handle: ({ data }) => {
      queue.push(() => void data.ticket!.get("019b0000-0000-7000-8000-0000000000ff")); return ["done"]; } });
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

test("a refused question that a route did not wait for is shown, and the caller still gets the answer", async (t) => {
  const { ask, send, said } = await desk(t);
  for (const path of ["/forgets", "/elsewhere"]) {
    const entry = `warning: ${forgot(`the route GET ${path}`, ": data.not_found")}`;
    assert.deepEqual(await ask("GET", path), [200, ["done"], entry]);
  }
  // One that the code catches is no mistake, and neither is one that would have succeeded.
  for (const path of ["/catches", "/works"]) {
    assert.deepEqual(await ask("GET", path), [200, ["done"]], path);
  }
  // The timer comes after the end of the request. Its question names the request that it is for, and ends nothing.
  assert.equal((await send("GET", "/too-late", { as: ana })).status, 200);
  await said("The route GET /too-late asked for records after its answer", "stderr");
  assert.deepEqual(await ask("GET", "/works"), [200, ["done"]]);
});
