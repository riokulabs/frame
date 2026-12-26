// Jobs in a started app: from the change that enqueues one until its row is gone. No test waits for a pause between two tries:
// it moves the time in the row.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";

const files = {
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [{ id: "fld_invoice_number", name: "number", type: "string", required: true, personal: false }],
  },
  "features/billing.ts": `import { allow, defineRole, flag, id, integer, job, route, service, string } from "@unpublished/sdk";
    const all = ["invoice.create", "invoice.read", "invoice.bill", "invoice.raise"].map((right) => allow(right));
    export const clerk = defineRole("clerk", { grants: all });
    export const seller = defineRole("seller", { grants: [allow("invoice.raise")] });
    export const counter = defineRole("counter", { grants: [allow("invoice.read")] });
    const calls: unknown[] = [];
    export const seen = route("GET /seen", { handle: () => calls });

    export const invoices = service("invoices", ({ data }) => ({
      numberOf: async (invoice: string) => (await data.invoice!.get(invoice)).number,
      mayCreate: () => "create" in data.invoice!,
    }));
    export const receipt = job("invoice.receipt", {
      input: { invoice: id("invoice", { required: true }), failures: integer() },
      rounds: { net: { digits: 2, rule: "half to even" } },
      async run({ input, data, use, job, workspace, linkTo, round }) {
        const { number } = await data.invoice!.get(input.invoice);
        calls.push({ key: job.id, try: job.try, number, again: await use(invoices).numberOf(input.invoice), workspace,
          link: linkTo("/invoices"), net: round("1.005", "net"), saves: "create" in data.invoice! || use(invoices).mayCreate() });
        if (job.try <= (input.failures ?? 0)) throw new Error("The other side is down.");
      },
    });
    export const count = job("invoice.count", { runsAs: "counter", async run({ data }) {
      calls.push({ invoices: await data.invoice!.count(), tickets: await data.ticket!.count().catch((error) => error.code) });
    } });
    // It waits between two questions, so that something can happen there.
    export const watch = job("invoice.watch", { tries: 1, async run({ data, job }) {
      await data.invoice!.count();
      calls.push({ watches: true });
      const mayGo = () => calls.some((call) => (call as { go?: true }).go);
      while (!mayGo() && !job.signal.aborted) await new Promise((next) => setTimeout(next, 20));
      if (job.signal.aborted) return;
      calls.push({ read: await data.invoice!.count().catch((error) => { calls.push({ code: error.code }); throw error; }) });
    } });
    export const go = route("POST /go", { handle: () => { calls.push({ go: true }); } });

    const jobs = ["invoice.receipt", "invoice.count", "invoice.watch"] as const;
    export const bill = route("POST /bill", {
      writes: ["invoice"], action: "invoice.bill", later: [...jobs],
      body: { number: string({ required: true }), failures: integer(), after: integer(), fails: flag(), job: string() },
      async handle({ body, data, later }) {
        const { id: invoice } = await data.invoice!.create({ number: body.number });
        const input = body.job ? {} : { invoice, ...(body.failures && { failures: body.failures }) };
        later(body.job ?? "invoice.receipt", input, body.after ? { after: body.after } : {});
        if (body.fails) throw new Error("It fails after it has enqueued a job.");
        return { invoice };
      },
    });
    // What this role may read, whoever calls it may not. And its job runs for whoever calls it.
    export const raise = route("POST /raise", {
      writes: [], action: "invoice.raise", runsAs: "counter", later: ["invoice.receipt"], body: { invoice: string({ required: true }) },
      async handle({ body, data, later }) {
        await data.invoice!.get(body.invoice);
        later("invoice.receipt", { invoice: body.invoice });
      },
    });`,
};
const known = ["agent", "clerk", "counter", "guest", "lead", "seller"];
const long = 3_600;

async function desk(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  const { database, workspace, send } = app;
  await addMember(database, workspace, { user: ana, roles: ["clerk"], known });
  const kims = await addMember(database, workspace, { user: kim, roles: ["clerk"], known });
  /** The jobs that are there. */
  const jobs = () =>
    database.read(workspace, ({ build, rows }) => {
      const all = build
        .selectFrom("sys_job")
        .select(["id", "name", "state", "code"])
        .where("workspace_id", "=", workspace);
      return rows(all.orderBy("name"), { id: "id", name: "text", state: "text", code: "text" });
    });
  /** What does not begin before its time is due now. */
  const makeDue = () =>
    database.transaction(workspace, async ({ build, run }) => {
      const at = stored("datetime", "2026-01-01T00:00:00Z");
      const later = build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspace);
      await run(later.where("state", "=", "later"));
    });
  /** What the jobs did, once this is so. */
  const until = async (isSo: () => Promise<boolean>) => {
    const end = Date.now() + 15_000;
    while (!(await isSo())) {
      assert.ok(
        Date.now() < end,
        JSON.stringify({ jobs: await jobs(), calls: await calls(), said: app.output.stderr }),
      );
      await pause(20);
    }
    return calls();
  };
  const calls = async () => (await send("GET", "/seen", { as: ana })).json as Record<string, unknown>[];
  const bill = (body: object, as: string = ana) => send("POST", "/bill", { as, body: { number: "R1", ...body } });
  const changeMember = (member: string, state: string) =>
    database.transaction(workspace, async ({ build, run }) => {
      const one = build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspace);
      assert.equal(await run(one.where("id", "=", member)), 1);
    });
  return { ...app, jobs, makeDue, until, calls, bill, changeMember, kim: kims };
}

test("a job runs once its change is saved, again after an error with the same ID, and then nothing of it is left", async (t) => {
  const { bill, jobs, calls, until, makeDue, workspace, port, output, database } = await desk(t);
  assert.equal((await bill({ fails: true })).status, 500);
  assert.deepEqual([await jobs(), await calls()], [[], []]);

  assert.equal((await bill({ failures: 2 })).status, 200);
  for (const count of [1, 2, 3]) {
    await until(async () => (await calls()).length === count);
    await until(async () => count === 3 || (await jobs())[0]?.state === "later");
    await makeDue();
  }
  await until(async () => (await jobs()).length === 0);
  const [first, ...others] = await calls();
  const link = `http://localhost:${port}/invoices`;
  const did = { key: first?.key, number: "R1", again: "R1", workspace, link, net: "1.00", saves: false };
  assert.deepEqual(
    [first, ...others],
    [1, 2, 3].map((count) => ({ ...did, try: count })),
  );
  assert.match(
    output.stderr,
    /The job invoice\.receipt .* did not succeed in try 1: job\.failed\. It is tried again later\./u,
  );
  assert.doesNotMatch(output.stderr, /The other side is down/u);

  // Not before its time, and with the record as it is then.
  const { json } = await bill({ after: long });
  await database.transaction(workspace, async ({ build, run }) => {
    await run(
      build
        .updateTable("invoice")
        .set({ number: "R2" })
        .where("workspace_id", "=", workspace)
        .where("id", "=", json.invoice),
    );
  });
  assert.deepEqual([(await jobs()).map(({ state }) => state), (await calls()).length], [["later"], 3]);
  await makeDue();
  assert.equal((await until(async () => (await calls()).length === 4))[3]?.number, "R2");
});

test("(S) a job has the rights that whoever caused it has now, and no others", async (t) => {
  const { bill, jobs, calls, until, makeDue, changeMember, send, database, workspace, kim: member } = await desk(t);
  const ended = async () => {
    await until(async () => (await jobs())[0]?.state === "failed");
    return (await jobs()).map(({ name, code }) => [name, code]);
  };
  await bill({ after: long }, kim);
  await changeMember(member, "suspended");
  await makeDue();
  assert.deepEqual(await ended(), [["invoice.receipt", "auth.principal_inactive"]]);
  assert.deepEqual(await calls(), [], "no code of it ran");

  // Suspended while it runs: what it asks next is refused.
  await changeMember(member, "active");
  await bill({ job: "invoice.watch" }, kim);
  await until(async () => (await calls()).some(({ watches }) => watches));
  await changeMember(member, "suspended");
  await send("POST", "/go", { as: ana });
  const after = await until(async () => (await calls()).some((call) => "code" in call || "read" in call));
  assert.deepEqual(after.at(-1), { code: "auth.principal_inactive" });

  // The role of the route that enqueues it is not handed on.
  await addMember(database, workspace, { user: tom, roles: ["seller"], known });
  const { json } = await bill({ after: long });
  assert.equal((await send("POST", "/raise", { as: tom, body: { invoice: json.invoice } })).status, 204);
  await until(async () => (await jobs()).filter(({ state }) => state === "failed").length === 3);
  assert.ok((await jobs()).some(({ code }) => code === "data.not_found" || code === "access.denied"));
  assert.ok(!(await calls()).some((call) => "number" in call));

  // With runsAs, the role alone: Ana may not read tickets either way, and the counter reads every invoice.
  await bill({ job: "invoice.count" });
  const counted = await until(async () => (await calls()).some((call) => "invoices" in call));
  assert.deepEqual(counted.at(-1), { invoices: 4, tickets: "access.denied" });
});

test("a stop gives a job that runs back at once, and the next process runs it with the same ID", async (t) => {
  const { bill, jobs, calls, until, tell, ended, start } = await desk(t);
  await bill({ job: "invoice.watch" });
  await until(async () => (await calls()).some(({ watches }) => watches));
  const [before] = await jobs();
  tell("SIGTERM");
  await ended;
  assert.deepEqual(await jobs(), [{ ...before, state: "waiting", code: null }]);
  await start();
  // It has one try, and the stop has not used it up.
  await until(async () => (await calls()).some(({ watches }) => watches));
  assert.deepEqual(
    (await jobs()).map(({ id, state }) => [id, state]),
    [[before?.id, "running"]],
  );
});
