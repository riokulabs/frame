// What follows an event in a started app: its jobs are saved with the change, or neither is.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";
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
/** For one test alone: a rule that asks about the customer changes who may delete one. */
const leaving = {
  "features/leave.ts": `import { allow, defineRole, id, job, on, route } from "@unpublished/sdk";
    const one = { invoice: id("invoice", { required: true }) };
    // Reads only the invoices of north, and can move their customer away from there.
    const north = { where: ({ record }: any) => record.customer.name.eq("north") } as const;
    export const local = defineRole("local", { grants: [allow("invoice.read", north),
      ...["customer.read", "customer.update", "invoice.pay", "invoice.delete", "invoice.leave", "invoice.end"].map((right) => allow(right))] });
    export const left = job("invoice.afterLeaving", { input: one, runsAs: "robot", async run({ input, data }) {
      (globalThis as any).calls.push("left " + (await data.invoice.get(input.invoice)).number);
    } });
    export const leaving = on("invoice.left", ({ event, later }) => later(left, { invoice: event.record }));
    export const leave = route("POST /leave/:invoice/:customer", {
      action: "invoice.leave", writes: ["customer"], emits: ["invoice.left"],
      async handle({ params, data, emit }) {
        await data.invoice.get(params.invoice);
        const { version } = await data.customer.get(params.customer, { lock: true });
        await data.customer.update(params.customer, { name: "south" }, { version });
        emit("invoice.left", params.invoice);
      } });
    export const end = route("POST /end/:invoice", {
      action: "invoice.end", writes: ["invoice"], calls: ["invoice.pay"], emits: ["invoice.left"],
      async handle({ params, data, run, emit }) {
        await run("invoice.pay", { id: params.invoice, version: 1 });
        await data.invoice.delete(params.invoice);
        emit("invoice.left", params.invoice);
      } });`,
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

test("(S) a record that changes along with another one starts its job, also if whoever did it may not read it", async (t) => {
  const { ask, make, heard } = await desk(t);
  const customer = await make("customers", { name: "Acme" });
  const invoice = await make("invoices", { number: "N1", customer });
  await heard(1);
  assert.equal((await ask("GET", `invoices/${invoice}`, { as: kim })).status, 403);
  const gone = await ask("DELETE", `customers/${customer}`, { ...seen(1), as: kim });
  assert.equal(gone.status, 200);
  assert.doesNotMatch(JSON.stringify(gone.json), new RegExp(invoice, "u"));
  assert.equal((await ask("POST", `customers/${customer}/restore`, { body: {} })).status, 200);
  assert.deepEqual(await heard(3), [
    "N1 invoice.created 1 customer number status",
    "N1 invoice.updated 2 customer",
    "N1 invoice.updated 3 customer",
  ]);
});

test("what follows an event starts also if the action hid its record or deleted it, and a step before counts too", async (t) => {
  const { ask, send, make, heard, database, workspace, output } = await desk(t, {}, leaving);
  await addMember(database, workspace, { user: tom, roles: ["local"], known });
  const customer = await make("customers", { name: "north" });
  const [one, two] = [
    await make("invoices", { number: "N1", customer }),
    await make("invoices", { number: "N2", customer }),
  ];
  await heard(2);
  const { status, json } = await send("POST", `/end/${two}`, { as: tom });
  assert.equal(status, 204, `${JSON.stringify(json)} ${output.stderr}`);
  assert.equal((await send("POST", `/leave/${one}/${customer}`, { as: tom })).status, 204, output.stderr);
  assert.equal((await ask("GET", `invoices/${one}`, { as: tom })).status, 404);
  assert.ok((await heard(3)).includes("left N1"));
  const commits = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_commit").select(["action", "events"]).where("workspace_id", "=", workspace), {
      ...{ action: "text", events: "json" },
    }),
  );
  const named = commits.filter(({ action }) => action === "invoice.end" || action === "invoice.leave");
  assert.deepEqual(
    Object.fromEntries(
      named.map(({ action, events }) => [
        action,
        (events as unknown as Record<string, unknown>[]).map(({ event, record, version }) => [event, record, version]),
      ]),
    ),
    {
      "invoice.end": [
        ["invoice.paid", two, 3],
        ["invoice.left", two, 3],
      ],
      "invoice.leave": [["invoice.left", one, 1]],
    },
  );
});

test("a job that changes the record which starts it ends after 32 of them", async (t) => {
  const { ask, make, jobs, output } = await desk(t, { CIRCLE: "yes" });
  const invoice = await make("invoices", { number: "N" });
  assert.equal((await ask("PATCH", `invoices/${invoice}`, { ...seen(1), body: { number: "M" } })).status, 200);
  for (const end = Date.now() + 20_000; ; await pause(50)) {
    const [one] = await jobs();
    if (one?.state === "failed") {
      assert.deepEqual(one, { name: "invoice.renumber", state: "failed", code: "job.too_many" });
      break;
    }
    assert.ok(Date.now() < end, JSON.stringify([await jobs(), output.stderr]));
  }
  // The 32nd wanted to start one more, so nothing of it was saved.
  assert.equal((await ask("GET", `invoices/${invoice}`)).json.number, `M${"+".repeat(31)}`);
});
