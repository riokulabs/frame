// One tent for one booking in a running app: what somebody hears who asks for a tent that is taken, hidden or not there.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";

const usual = { personal: false } as const;
const files = {
  "app.config.json": {
    ...{
      app: "helpdesk",
      plugins: ["@unpublished/edge-rest", "desk"],
      mayUse: { desk: ["tent.read"] },
      mayWrite: { desk: ["booking"] },
    },
  },
  "schema/tent.json": {
    ...{ format: 1, id: "col_tent", name: "tent", plural: "tents", scope: "workspace" },
    fields: [{ id: "fld_tent_name", name: "name", type: "string", required: true, ...usual }],
  },
  "schema/pool.json": {
    ...{ format: 1, id: "col_pool", name: "pool", plural: "pools", scope: "workspace" },
    fields: [{ id: "fld_pool_size", name: "size", type: "integer", required: true, ...usual }],
  },
  "schema/loan.json": {
    ...{ format: 1, id: "col_loan", name: "loan", plural: "loans", scope: "workspace" },
    fields: [
      { id: "fld_ln_pool", name: "pool", type: "relation", target: "pool", required: true, ...usual },
      { id: "fld_ln_period", name: "period", type: "period", required: true, ...usual },
      { id: "fld_ln_chairs", name: "chairs", type: "integer", min: 1, required: true, ...usual },
    ],
    takes: [{ id: "tak_ln_chair", thing: "pool", during: "period", of: "size", amount: "chairs" }],
  },
  "schema/booking.json": {
    ...{ format: 1, id: "col_booking", name: "booking", plural: "bookings", scope: "workspace" },
    fields: [
      { id: "fld_bk_tent", name: "tent", type: "relation", target: "tent", required: true, ...usual },
      { id: "fld_bk_period", name: "period", type: "period", required: true, ...usual },
      { id: "fld_bk_note", name: "note", type: "string", ...usual },
      {
        ...{ id: "fld_bk_status", name: "status", type: "state", initial: "open", ...usual },
        states: [
          { id: "st_bk_open", name: "open", category: "active" },
          { id: "st_bk_off", name: "off", category: "canceled" },
        ],
        transitions: [
          { action: "cancel", from: ["open"], to: "off" },
          { action: "reopen", from: ["off"], to: "open" },
        ],
      },
    ],
    takes: [{ id: "tak_tent", thing: "tent", during: "period" }],
  },
  // Kim sees only tents that she has made, and may change every booking. Tom may not book.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const booking = ["create", "read", "update", "delete", "restore", "cancel", "reopen"].map((verb) => allow("booking." + verb));
    const orders = ["booking.order", "booking.promise", "desk.note.quick"].map((name) => allow(name));
    export const lead = defineRole("lead", { grants: [allow(["tent.create", "tent.read", "pool.create", "pool.read"]),
      allow(["loan.create", "loan.read", "loan.update"]), ...booking, ...orders] });
    export const clerk = defineRole("clerk", { grants: [...booking, ...orders, allow("tent.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });
    export const reader = defineRole("reader", { grants: [allow(["tent.read", "booking.read"])] });`,
  "features/orders.ts": `import { allow, defineAction, id, job, string } from "@unpublished/sdk";
    const input = { tent: id("tent", { required: true }), start: string({ required: true }), end: string({ required: true }) };
    export const promised = job("booking.promise", { input, writes: ["booking"],
      async run({ input: { tent, start, end }, data }) { await data.booking!.create({ tent, period: { start, end } }); } });
    export const order = defineAction("booking.order", { summary: "Books", input: { ...input, later: string() }, output: {},
      risk: "low", writes: ["booking"],
      async run({ data, later }, { tent, start, end, later: how }) {
        if (how === "yes") later(promised, { tent, start, end });
        else await data.booking!.create({ tent, period: { start, end } });
        // Its job is written after all is given out, and right before the end.
        if (how === "also") later(promised, { tent, start: "2098-01-01T08:00:00Z", end: "2098-01-01T09:00:00Z" });
        return {};
      } });`,
  "node_modules/desk/package.json": { type: "module" },
  "node_modules/desk/plugin.manifest.json": {
    ...{ format: 1, key: "desk", module: "./index.js", schema: ["desk.note"] },
    runsAs: { role: "desk.system", grants: ["tent.read"] },
    routes: [{ name: "POST /desk/bookings", action: "desk.note.quick", writes: ["booking"] }],
  },
  "node_modules/desk/schema/note.json": {
    ...{ format: 1, id: "col_note", name: "desk.note", plural: "notes", scope: "workspace" },
    fields: [{ id: "fld_note_text", name: "text", type: "string", ...usual }],
  },
  "node_modules/desk/index.js": `import { definePlugin, route, string } from "@unpublished/sdk";
    export default definePlugin({ key: "desk", contributes: [route("POST /desk/bookings", {
      action: "desk.note.quick", writes: ["booking"], body: { tent: string(), start: string(), end: string() },
      handle: async ({ body: { tent, ...period }, data }) => { await data.booking.create({ tent, period }); return []; } })] });`,
};

/** From and to an hour of one day. */
const hours = (from: number, to: number) => ({
  start: new Date(Date.UTC(2099, 0, 10, from)).toISOString(),
  end: new Date(Date.UTC(2099, 0, 10, to)).toISOString(),
});
const taken = [409, "allocation.taken", ["tent", "period"]];

async function desk(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  const { database, workspace, send } = app;
  for (const [user, role] of Object.entries({ [ana]: "lead", [kim]: "clerk", [tom]: "reader" })) {
    await addMember(database, workspace, { user, roles: [role], known: ["lead", "clerk", "reader"] });
  }
  /** The status, the code and the fields. */
  const ask = async (method: string, path: string, body?: object, as = ana, headers = {}) => {
    const { status, json } = await send(method, path, { as, ...(body && { body }), headers });
    return status < 300 ? json : [status, json.code, json.fields];
  };
  const tent = async (as = ana) => String((await ask("POST", "/api/v1/tents", { name: "Lodge" }, as)).id);
  const book = (one: string, from: number, to: number, as = ana, headers = {}) =>
    ask("POST", "/api/v1/bookings", { tent: one, period: hours(from, to) }, as, headers);
  const count = () =>
    database.read(workspace, async ({ build, rows }) => {
      const all = (table: string, name: string) =>
        build.selectFrom(table).select(name).where("workspace_id", "=", workspace);
      const [saved, given] = [
        await rows(all("booking", "id"), { id: "id" }),
        await rows(all("sys_taken", "record"), { record: "id" }),
      ];
      return [saved.length, given.length];
    });
  return { ...app, ask, tent, book, count };
}

test("(S) taken is said with the fields that were sent, over each way that an app has, and nothing is saved", async (t) => {
  const { ask, tent, book, count, database, workspace, output } = await desk(t);
  const lodge = await tent();
  const key = { "Idempotency-Key": '"once"' };
  const first = await book(lodge, 8, 10, ana, key);
  assert.deepEqual(await book(lodge, 8, 10, ana, key), first, "the same request again has the first answer");
  const { id, version } = await book(lodge, 10, 12);
  assert.deepEqual(await count(), [2, 2]);

  assert.deepEqual(await book(lodge, 9, 11), taken);
  const at = `/api/v1/bookings/${id}`;
  const seen = (of: number) => ({ "If-Match": `"${of}"` });
  assert.deepEqual(await ask("PATCH", at, { period: hours(9, 11) }, ana, seen(version)), [
    409,
    "allocation.taken",
    ["period"],
  ]);
  const order = { tent: lodge, ...hours(9, 11) };
  assert.deepEqual(await ask("POST", "/api/v1/bookings/order", order), [409, "allocation.taken", ["tent"]]);
  assert.deepEqual(await ask("POST", "/desk/bookings", order), [409, "allocation.taken", ["tent"]]);
  assert.deepEqual(await count(), [2, 2]);

  // A job that finds the tent taken has failed at once: it would hear the same in its next try.
  await ask("POST", "/api/v1/bookings/order", { ...order, later: "yes" });
  const jobs = () =>
    database.read(workspace, async ({ build, rows }) => {
      const all = build.selectFrom("sys_job").select(["state", "code", "try"]).where("workspace_id", "=", workspace);
      return (await rows(all, { state: "text", code: "text", try: "integer" })).map((row) => [
        row.state,
        row.code,
        Number(row.try),
      ]);
    });
  for (const end = Date.now() + 10_000; (await jobs())[0]?.[0] !== "failed"; await pause(50)) {
    assert.ok(Date.now() < end, output.stderr);
  }
  assert.deepEqual(await jobs(), [["failed", "allocation.taken", 1]]);

  // Without a field that was sent, none is named. A restore names those of the booking that was asked for.
  await ask("POST", `${at}/cancel`, {}, ana, seen(version));
  const other = await book(lodge, 11, 12);
  assert.deepEqual(await ask("POST", `${at}/reopen`, {}, ana, seen(version + 1)), [409, "allocation.taken", undefined]);
  await ask("DELETE", `/api/v1/bookings/${other.id}`);
  await book(lodge, 10, 12);
  assert.deepEqual(await ask("POST", `/api/v1/bookings/${other.id}/restore`), taken);
});

test("(S) whoever waits too long for a tent that somebody is just taking hears that trying again helps", async (t) => {
  const { tent, book, count, send, holdAt } = await desk(t);
  const lodge = await tent();
  const held = holdAt("2098-01-01T08:00:00Z");
  const order = { tent: lodge, ...hours(8, 10), later: "also" };
  const first = send("POST", "/api/v1/bookings/order", { as: ana, body: order });
  const letGo = await Promise.race([held, first.then(({ body }) => assert.fail(`It was not held: ${body}`))]);
  const other = await send("POST", "/api/v1/bookings", { as: ana, body: { tent: lodge, period: hours(20, 22) } });
  assert.deepEqual([other.status, other.json.code, other.json.fields], [503, "system.busy", undefined]);
  assert.match(String(other.headers["retry-after"]), /^\d+$/u);
  letGo();
  // It had the tent, and its time is over by itself: that is no crowd.
  const { status: own, json: slow } = await first;
  assert.deepEqual([own, slow.code], [503, "action.too_slow"]);
  assert.deepEqual(await count(), [0, 0]);
  assert.equal((await book(lodge, 20, 22)).version, 1);
});

test("(S) a loan of three chairs that wants eight hears only that, as long as others have five of the ten", async (t) => {
  const { ask } = await desk(t);
  const pool = String((await ask("POST", "/api/v1/pools", { size: 10 })).id);
  const lend = (chairs: number) => ask("POST", "/api/v1/loans", { pool, chairs, period: hours(8, 10) });
  const { id } = await lend(3);
  await lend(5);
  assert.deepEqual(await lend(3), [409, "allocation.taken", ["pool", "period", "chairs"]]);
  const change = (chairs: number) => ask("PATCH", `/api/v1/loans/${id}`, { chairs }, ana, { "If-Match": '"1"' });
  assert.deepEqual(await change(8), [409, "allocation.taken", ["chairs"]]);
  assert.equal((await change(5)).version, 2);
});

test("(S) a tent that is hidden, of another company or not there gives one answer, taken or free", async (t) => {
  const { ask, tent, book, count, database, workspace } = await desk(t);
  const [free, busy, foreign, foreignBusy] = [await tent(), await tent(), randomUUIDv7(), randomUUIDv7()];
  const booking = await book(busy, 8, 10);
  const other = randomUUIDv7();
  await database.transaction(other, async ({ build, run }) => {
    const now = stored("datetime", "2026-12-26T10:00:00.000Z");
    for (const id of [foreign, foreignBusy]) {
      const always = { version: 1, edit_version: 1, created_at: now, updated_at: now };
      await run(
        build.insertInto("sys_record").values({ workspace_id: other, id, collection: "app.col_tent", state: "live" }),
      );
      await run(build.insertInto("tent").values({ workspace_id: other, id, ...always, name: "Lodge" }));
    }
    const row = {
      workspace_id: other,
      record: randomUUIDv7(),
      entry: "app.tak_tent",
      thing: foreignBusy,
      counts_with: "thing",
      amount: 1,
    };
    await run(build.insertInto("sys_taken").values({ ...row, starts_at: null, ends_at: null }));
  });
  const nobodys = await book(randomUUIDv7(), 8, 10, kim);
  assert.deepEqual(nobodys.slice(0, 2), [404, "data.not_found"]);
  for (const one of [free, busy, foreign, foreignBusy]) {
    assert.deepEqual(await book(one, 8, 10, kim), nobodys);
    assert.deepEqual((await book(one, 8, 10, tom)).slice(0, 2), [403, "access.denied"]);
  }
  // Kim does not see the tent, and may change its booking all the same. She hears only of what she has sent.
  await book(busy, 12, 14);
  const change = { period: hours(9, 13) };
  assert.deepEqual(await ask("PATCH", `/api/v1/bookings/${booking.id}`, change, kim, { "If-Match": '"1"' }), [
    409,
    "allocation.taken",
    ["period"],
  ]);
  assert.deepEqual(await count(), [2, 2]);
  assert.equal(workspace === other, false);
});
