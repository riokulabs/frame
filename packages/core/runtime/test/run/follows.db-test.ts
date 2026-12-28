// What follows an event in a started app: its jobs are saved with the change, or neither is.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started } from "../support/app-with-rest.ts";
import { engine } from "../support/watched-server.ts";

const files = {
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
  "schema/customer.json": {
    ...{ format: 1, id: "col_customer", name: "customer", plural: "customers", scope: "workspace" },
    fields: [{ id: "fld_customer_name", name: "name", type: "string", required: true, personal: false }],
  },
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [
      { id: "fld_invoice_number", name: "number", type: "string", required: true, personal: false },
      {
        ...{ id: "fld_invoice_customer", name: "customer", type: "relation", target: "customer" },
        ...{ onDelete: "unlink", personal: false },
      },
      {
        ...{ id: "fld_invoice_status", name: "status", type: "state", personal: false, initial: "open" },
        states: [
          { id: "st_invoice_open", name: "open", category: "waiting" },
          { id: "st_invoice_paid", name: "paid", category: "done" },
        ],
        transitions: [{ action: "pay", from: ["open"], to: "paid", event: "paid" }],
      },
    ],
  },
  "features/follow.ts": `import { allow, defineRole, id, job, on, route, string } from "@unpublished/sdk";
    const all = ["customer", "invoice"].flatMap((name) => ["create", "read", "update", "delete", "restore"].map((word) => allow(name + "." + word)));
    export const clerk = defineRole("clerk", { grants: [...all, allow("invoice.pay"), allow("invoice.renumber")] });
    export const remover = defineRole("remover", { grants: [allow("customer.read"), allow("customer.delete")] });
    export const robot = defineRole("robot", { grants: [allow("invoice.read")] });
    const calls: string[] = ((globalThis as any).calls = []);
    export const seen = route("GET /seen", { handle: () => calls });

    const one = { invoice: id("invoice", { required: true }) };
    export const sendReceipt = job("invoice.sendReceipt", { input: one, runsAs: "robot", async run({ input, data }) {
      calls.push("receipt for " + (await data.invoice.get(input.invoice)).number);
    } });
    export const receipt = on("invoice.paid", ({ event, later }) => {
      later(sendReceipt, { invoice: event.record });
      if (process.env.BREAKS) throw new Error("After it has started one.");
    });
    export const tell = job("invoice.tell", { input: { ...one, what: string({ required: true }) }, runsAs: "robot", async run({ input, data }) {
      const { number } = await data.invoice.get(input.invoice);
      calls.push([number, input.what].join(" "));
    } });
    export const renumber = job("invoice.renumber", { input: one, writes: ["invoice"], async run({ input, data }) {
      const { number } = await data.invoice.get(input.invoice);
      await data.invoice.update(input.invoice, { number: number + "+" });
    } });
    export const told = on(["invoice.created", "invoice.updated", "invoice.deleted", "invoice.restored"], ({ event, later }) => {
      if (process.env.CIRCLE) return event.name === "invoice.updated" ? later(renumber, { invoice: event.record }) : undefined;
      if (event.name !== "invoice.deleted") later(tell, { invoice: event.record, what: [event.name, event.version, ...event.changed].join(" ") });
    });`,
};
const known = ["clerk", "remover", "robot", "local"];

async function desk(t: TestContext, more: Readonly<Record<string, string>> = {}, own: object = {}) {
  const app = await started(t, undefined, { ...more, ENGINE: engine }, { ...files, ...own });
  const { database, workspace, send } = app;
  await addMember(database, workspace, { user: ana, roles: ["clerk"], known });
  await addMember(database, workspace, { user: kim, roles: ["remover"], known });
  const ask = async (method: string, path: string, options: object = {}) => {
    const { status, json } = await send(method, `/api/v1/${path}`, { as: ana, ...options });
    return { status, json };
  };
  const make = async (path: string, body: object): Promise<string> => {
    const { status, json } = await ask("POST", path, { body });
    assert.equal(status, 201, JSON.stringify(json));
    return json.id;
  };
  const jobs = () =>
    database.read(workspace, ({ build, rows }) => {
      const own = build.selectFrom("sys_job").select(["name", "state", "code"]).where("workspace_id", "=", workspace);
      return rows(own, { name: "text", state: "text", code: "text" });
    });
  const calls = async (): Promise<string[]> => (await send("GET", "/seen", { as: ana })).json;
  /** Until so many jobs have run. */
  const heard = async (count: number) => {
    for (const end = Date.now() + 15_000; ; await pause(20)) {
      const all = await calls();
      if (all.length >= count) {
        return all.toSorted();
      }
      assert.ok(Date.now() < end, JSON.stringify({ all, jobs: await jobs(), said: app.output.stderr }));
    }
  };
  return { ...app, ask, make, jobs, calls, heard };
}
const seen = (version: number) => ({ headers: { "if-match": `"${version}"` } });

test("a record that is made, changed, paid, deleted and restored starts what follows each of it, once", async (t) => {
  const { ask, make, heard } = await desk(t);
  const invoice = await make("invoices", { number: "N1" });
  await heard(1);
  assert.equal((await ask("PATCH", `invoices/${invoice}`, { ...seen(1), body: { number: "N2" } })).status, 200);
  await heard(2);
  // The same value again is no change, so nothing follows it.
  await ask("PATCH", `invoices/${invoice}`, { ...seen(2), body: { number: "N2" } });
  assert.equal((await ask("POST", `invoices/${invoice}/pay`, { ...seen(2), body: {} })).status, 200);
  await heard(4);
  assert.equal((await ask("DELETE", `invoices/${invoice}`, seen(3))).status, 200);
  assert.equal((await ask("POST", `invoices/${invoice}/restore`, { body: {} })).status, 200);
  assert.deepEqual(await heard(5), [
    "N1 invoice.created 1 number status",
    "N2 invoice.restored 5",
    "N2 invoice.updated 2 number",
    "N2 invoice.updated 3 status",
    "receipt for N2",
  ]);
});

test("(S) if what follows breaks, the change and the job that it had started are both gone", async (t) => {
  const { ask, make, heard, jobs, output } = await desk(t, { BREAKS: "yes" });
  const invoice = await make("invoices", { number: "N1" });
  await heard(1);
  const { status, json } = await ask("POST", `invoices/${invoice}/pay`, { ...seen(1), body: {} });
  assert.deepEqual([status, json.code], [500, "action.failed"]);
  assert.deepEqual(await jobs(), []);
  const { json: now } = await ask("GET", `invoices/${invoice}`);
  assert.deepEqual([now.version, now.status], [1, "open"]);
  assert.match(output.stderr, /the code in features\/follow\.ts that follows invoice\.paid failed/u);
});

/** A plugin that hears of each change of an invoice, and may read only its number. */
const inPlugin = "node_modules/@kite/diary";
const withDiary = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "@kite/diary"] },
    mayUse: { "@kite/diary": ["invoice.read"] },
  },
  [`${inPlugin}/package.json`]: { type: "module" },
  [`${inPlugin}/plugin.manifest.json`]: {
    ...{ format: 1, framework: "~0.0.0", key: "diary", module: "./index.js" },
    ...{ jobs: ["diary.page.write"], follows: ["invoice.updated"] },
    runsAs: { role: "diary.system", grants: [{ right: "invoice.read", fields: ["number"] }] },
  },
  [`${inPlugin}/index.js`]: `import { definePlugin, id, job, on, string } from "@unpublished/sdk";
    const input = { invoice: id("invoice", { required: true }), changed: string() };
    const write = job("diary.page.write", { input, async run({ input, data }) {
      const { number } = await data.invoice.get(input.invoice);
      globalThis.calls.push(["diary", number, input.changed].join(" ").trim());
    } });
    const heard = on("invoice.updated", ({ event, later }) => {
      later(write, { invoice: event.record, changed: event.changed.join(" ") });
      if (process.env.PLUGIN_BREAKS) throw new Error("After it has started one.");
    });
    export default definePlugin({ key: "diary", contributes: [write, heard] });`,
};

test("(S) a plugin hears of each change, and not the name of a field that it may not read", async (t) => {
  const { ask, make, calls, heard } = await desk(t, {}, withDiary);
  const invoice = await make("invoices", { number: "N1" });
  assert.equal((await ask("PATCH", `invoices/${invoice}`, { ...seen(1), body: { number: "N2" } })).status, 200);
  await heard(3);
  assert.equal((await ask("POST", `invoices/${invoice}/pay`, { ...seen(2), body: {} })).status, 200);
  await heard(6);
  assert.deepEqual(
    (await calls()).filter((one) => one.startsWith("diary")),
    ["diary N2 number", "diary N2"],
  );
});

test("(S) if what follows in a plugin breaks, the change and all its jobs are gone, and the report names the plugin", async (t) => {
  const { ask, make, heard, jobs, output } = await desk(t, { PLUGIN_BREAKS: "yes" }, withDiary);
  const invoice = await make("invoices", { number: "N1" });
  await heard(1);
  const { status, json } = await ask("PATCH", `invoices/${invoice}`, { ...seen(1), body: { number: "N2" } });
  assert.deepEqual([status, json.code], [500, "action.failed"]);
  assert.deepEqual([await jobs(), (await ask("GET", `invoices/${invoice}`)).json.number], [[], "N1"]);
  assert.match(output.stderr, /the code in @kite\/diary: contributes\[1\] that follows invoice\.updated failed/u);
});
