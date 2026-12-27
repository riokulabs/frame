// Jobs in a started app: from the change that enqueues one until its row is gone. No test waits for a pause between two tries:
// it moves the time in the row.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";

const placeOfJob = new URL("connect/place.js", import.meta.resolve("@unpublished/database")).href;
/** The emoji has two parts, and the 200th character is the first of them. */
const tooLong = `${"n".repeat(199)}😀 at this address`;
const files = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "mail"] },
    settings: { mail: { sender: "desk@example.com" } },
  },
  "node_modules/mail/package.json": { type: "module" },
  "node_modules/mail/plugin.manifest.json": {
    ...{
      format: 1,
      framework: "~0.0.0",
      key: "mail",
      module: "./index.js",
      jobs: ["mail.note.send"],
      schema: ["mail.note"],
    },
    settings: { type: "object", properties: { sender: { type: "string" } } },
    routes: [{ name: "POST /mail", action: "mail.note.queue", writes: ["mail.note"] }],
    runsAs: { role: "mail.system", grants: ["mail.note.create", "mail.note.read"] },
  },
  "node_modules/mail/schema/note.json": {
    ...{ format: 1, id: "col_note", name: "mail.note", plural: "notes", scope: "workspace" },
    fields: [{ id: "fld_note_text", name: "text", type: "text", personal: false }],
  },
  // It hands on what its job could do. The app has given it no right.
  "node_modules/mail/index.js": `import { definePlugin, id, job, route, string } from "@unpublished/sdk";
    const did = [];
    const send = job("mail.note.send", { input: { note: id("mail.note", { required: true }) }, async run({ input, data, settings, job }) {
      const { text } = await data["mail.note"].get(input.note);
      did.push([job.try, settings.get("sender"), text, await data.invoice.count().catch((error) => error.code)]);
    } });
    const queue = route("POST /mail", { action: "mail.note.queue", writes: ["mail.note"], body: { text: string({ required: true }) },
      handle: async ({ body, data, later }) => {
        later(send, { note: (await data["mail.note"].create({ text: body.text })).id });
        return did;
      } });
    export default definePlugin({ key: "mail", contributes: [send, queue], stop() { console.error("The plugin mail stops."); } });`,
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [{ id: "fld_invoice_number", name: "number", type: "string", required: true, personal: false }],
  },
  "features/billing.ts": `import { type RouteData, allow, Decimal, defineRole, flag, id, integer, job, route, service, shown, string } from "@unpublished/sdk";
    const all = ["invoice.create", "invoice.read", "invoice.bill", "invoice.raise", "mail.note.queue", "mail.note.create", "mail.note.read", "ticket.read"].map((right) => allow(right));
    export const clerk = defineRole("clerk", { grants: [...all, allow("invoice.stop")] });
    export const seller = defineRole("seller", { grants: [allow("invoice.raise")] });
    export const picky = defineRole("picky", { grants: [
      allow("invoice.create"), allow("invoice.bill"), allow("invoice.read", { where: ({ record }) => record.number.eq("R9") })] });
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
        // Its rights were looked up twice by now, and it still stands behind the requests.
        const { placeOfNow } = await import("${placeOfJob}");
        const place = placeOfNow();
        calls.push({ isJob: place?.isJob, queue: place?.queue, key: job.id, try: job.try, number, again: await use(invoices).numberOf(input.invoice), workspace,
          link: linkTo("/invoices"), net: round(Decimal.from("1.015"), "net"), saves: "create" in data.invoice! || use(invoices).mayCreate() });
        if (job.try <= (input.failures ?? 0)) throw new Error("The other side is down.");
      },
    });
    export const count = job("invoice.count", { runsAs: "counter", async run({ data }) {
      calls.push({ invoices: await data.invoice!.count(), tickets: await data.ticket!.count().catch((error) => error.code) });
    } });
    const showing = async ({ input, data }: { input: { invoice: string }; data: RouteData }) => {
      calls.push({ shown: (await data.invoice!.get(input.invoice)).number });
    };
    export const show = job("invoice.show", {
      runsAs: "counter", input: { invoice: id("invoice", { required: true }) }, run: showing });
    export const hand = job("invoice.hand", {
      runsAs: "counter", input: { invoice: id("invoice", { required: true, asRole: true }) }, run: showing });
    // It waits between two questions, so that something can happen there.
    export const watch = job("invoice.watch", { tries: 1, async run({ data, job }) {
      await data.invoice!.count();
      calls.push({ watches: true });
      const mayGo = () => calls.some((call) => (call as { go?: true }).go);
      while (!mayGo() && !job.signal.aborted) await new Promise((next) => setTimeout(next, 20));
      if (job.signal.aborted) return;
      calls.push({ read: await data.invoice!.count().catch((error) => { calls.push({ code: error.code }); throw error; }) });
    } });
    export const die = job("invoice.die", { async run({ job }) {
      if (process.env.DIES === "exit") process.exit(1);
      if (process.env.DIES === "throw") {
        setTimeout(() => { throw new Error("Nobody catches this."); });
        await new Promise(() => {});
      }
      calls.push({ key: job.id, try: job.try });
    } });
    export const go = route("POST /go", { roles: ["clerk"], handle: () => { calls.push({ go: true }); } });

    // It ends when somebody has changed the invoice, which needs no request.
    export const follow = job("invoice.follow", { input: { invoice: id("invoice", { required: true }) }, async run({ input, data }) {
      calls.push({ watches: true });
      while ((await data.invoice!.get(input.invoice)).number !== "R2") await new Promise((next) => setTimeout(next, 20));
      console.error("The job is done.");
    } });
    const ofInvoice = { "invoice.show": show, "invoice.hand": hand, "invoice.follow": follow };
    const others = { "invoice.count": count, "invoice.watch": watch, "invoice.die": die };
    export const bill = route("POST /bill", {
      writes: ["invoice"], action: "invoice.bill",
      body: { number: string({ required: true }), failures: integer(), after: integer(), fails: flag(), job: string() },
      async handle({ body, data, later }) {
        const { id: invoice } = await data.invoice!.create({ number: body.number });
        const when = body.after ? { after: \`\${body.after} seconds\` as const } : {};
        if (body.job && body.job in ofInvoice) later(ofInvoice[body.job as keyof typeof ofInvoice], { invoice }, when);
        else if (body.job) later(others[body.job as keyof typeof others], {}, when);
        else later(receipt, { invoice, ...(body.failures && { failures: body.failures }) }, when);
        if (body.fails) throw new Error("It fails after it has enqueued a job.");
        return { invoice };
      },
    });
    export const givesUp = job("invoice.giveUp", { input: { how: string({ required: true }) }, async run({ input, job }) {
      const address = "ana@example.com";
      switch (input.how) {
        case "in the code": return job.giveUp("No mailbox at this address.", { to: shown(address), id: job.try });
        case "put together": return (job.giveUp as any)(\`No mailbox at \${address}\`, { [address]: 1 });
        case "no text": return (job as any).giveUp();
        case "too long": return job.giveUp("${tooLong}");
      }
    } });
    export const stops = route("POST /stop", { writes: [], action: "invoice.stop", body: { how: string({ required: true }) },
      handle: ({ body, later }) => { later(givesUp, { how: body.how }); } });
    // What this role may read, whoever calls it may not. And its job runs for whoever calls it.
    export const raise = route("POST /raise", {
      writes: [], action: "invoice.raise", runsAs: "counter", body: { invoice: string({ required: true }) },
      async handle({ body, data, later }) {
        await data.invoice!.get(body.invoice);
        later(receipt, { invoice: body.invoice });
      },
    });`,
};
const known = ["agent", "clerk", "counter", "guest", "lead", "picky", "seller"];
const long = 3_600;

async function desk(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const app = await started(t, undefined, more, files);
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
  /** What does not begin before its time is due now. For one that runs: its process has said nothing for too long. */
  const makeDue = (state = "later") =>
    database.transaction(workspace, async ({ build, run }) => {
      const at = stored("datetime", "2026-01-01T00:00:00Z");
      const later = build.updateTable("sys_job").set({ at }).where("workspace_id", "=", workspace);
      await run(later.where("state", "=", state));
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
  const did = {
    key: first?.key,
    isJob: true,
    queue: workspace,
    number: "R1",
    again: "R1",
    workspace,
    link,
    net: "1.02",
    saves: false,
  };
  assert.deepEqual(
    [first, ...others],
    [1, 2, 3].map((count) => ({ ...did, try: count })),
  );
  assert.match(
    output.stderr,
    /The job invoice\.receipt .* did not succeed in try 1: job\.failed\. It is tried again later\./u,
  );
  assert.match(output.stderr, /\n {2}The error says: The other side is down\.\n/u);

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

  // It was enqueued where nobody was signed in, and has lost its own role since. That of the route is not meant for it.
  await bill({ after: long });
  await database.transaction(workspace, async ({ build, run }) => {
    const asker = stored("json", { kind: "system", role: "clerk" });
    const one = build.updateTable("sys_job").set({ asker }).where("workspace_id", "=", workspace);
    await run(one.where("state", "=", "later"));
  });
  await makeDue();
  await until(async () => (await jobs()).some(({ code }) => code === "job.needs_role"));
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
  await until(async () => (await jobs()).filter(({ state }) => state === "failed").length === 4);
  assert.ok((await jobs()).some(({ code }) => code === "data.not_found" || code === "access.denied"));
  assert.ok(!(await calls()).some((call) => "number" in call));

  // With runsAs, the role alone: Ana may read tickets, and the counter may not.
  await bill({ job: "invoice.count" });
  const counted = await until(async () => (await calls()).some((call) => "invoices" in call));
  assert.deepEqual(counted.at(-1), { invoices: 5, tickets: "access.denied" });
});

test("(S) a job with a role gets a new record only if whoever made it may read it, or if asRole says so", async (t) => {
  const { bill, jobs, calls, until, database, workspace, output } = await desk(t);
  await addMember(database, workspace, { user: tom, roles: ["picky"], known });
  const refused = await bill({ number: "R1", job: "invoice.show" }, tom);
  assert.deepEqual([refused.status, refused.json.code, refused.json.fields], [404, "data.not_found", undefined]);
  const invoices = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("invoice").select("id").where("workspace_id", "=", workspace), { id: "id" }),
  );
  assert.deepEqual([invoices, await jobs()], [[], []]);
  assert.match(
    output.stderr,
    /The action invoice\.bill gave the job invoice\.show a record in invoice that whoever asked/u,
  );

  assert.equal((await bill({ number: "R9", job: "invoice.show" }, tom)).status, 200);
  assert.equal((await bill({ number: "R1", job: "invoice.hand" }, tom)).status, 200);
  const shown = await until(async () => (await calls()).length === 2);
  assert.deepEqual(new Set(shown.map(({ shown }) => shown)), new Set(["R9", "R1"]));
});

test("a process that dies in the middle of a job loses it, and the next one runs it again with the same ID", async (t) => {
  const { bill, jobs, calls, until, makeDue, ended, start } = await desk(t, { DIES: "exit" });
  await bill({ job: "invoice.die", after: long });
  const [job] = await jobs();
  await makeDue();
  await ended;
  assert.equal((await jobs())[0]?.state, "running");
  await start({ DIES: undefined });
  await makeDue("running");
  await until(async () => (await jobs()).length === 0);
  assert.deepEqual(await calls(), [{ key: job?.id, try: 2 }]);
});

test("(S) a job of a plugin has the role and the settings of the plugin, and not the rights of whoever caused it", async (t) => {
  const { send, until, jobs } = await desk(t);
  const queue = async () => (await send("POST", "/mail", { as: ana, body: { text: "Hello" } })).json;
  assert.deepEqual(await queue(), []);
  await until(async () => (await jobs()).length === 0);
  assert.deepEqual(await queue(), [[1, "desk@example.com", "Hello", "access.denied"]]);
});

test("(S) S-057.4 of a job that gives up, only a text that stands in its code is kept, and what somebody typed is nowhere", async (t) => {
  const { send, database, workspace, jobs, until, output } = await desk(t, {
    ...production,
    APP__CORE__ENVIRONMENT: "production",
  });
  for (const how of ["in the code", "put together", "no text", "too long"]) {
    assert.equal((await send("POST", "/stop", { as: ana, body: { how } })).status, 204, how);
  }
  await until(async () => (await jobs()).filter(({ state }) => state === "failed").length === 4);
  const rows = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_job").select(["id", "code", "reason"]).where("workspace_id", "=", workspace), {
      ...{ id: "id", code: "text", reason: "text" },
    }),
  );
  assert.deepEqual(new Set(rows.map(({ code }) => code)), new Set(["job.given_up"]));
  const reasons = rows.map(({ reason }) => reason);
  assert.deepEqual(new Set(reasons), new Set(["No mailbox at this address.", null, "n".repeat(199)]));
  const entries = output.stdout.split("\n").filter((line) => line.includes('"job.failed"'));
  const [first = "", ...others] = entries.toSorted(
    (one, other) => Number(other.includes("shown")) - Number(one.includes("shown")),
  );
  const { text, values, shown, leftOut } = JSON.parse(first);
  const id = rows.find(({ reason }) => reason === text)?.id;
  // The ID of the job stays, so the entry can be found, and the value of the same name is counted.
  assert.deepEqual([values, shown, leftOut], [{ id, try: 1, to: "ana@example.com" }, ["to"], 1]);
  assert.equal(others.length, 3);
  assert.doesNotMatch(others.join(""), /ana@example/u);
});
