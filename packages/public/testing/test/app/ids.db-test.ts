// Time stands still in an app under test, and two runs make the same IDs (RFC 33 rules 11 and 12, S-053.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, openDatabase } from "@unpublished/database";
import { type TestApp, type TestWorkspace, testApp } from "@unpublished/testing";
import { folderWith } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

/** What an action and the test tell each other. They run in one process. */
const shared: { wait?: Promise<void> } = {};
Object.assign(globalThis, { idsTest: shared });

const folder = await folderWith({
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": {
    ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
    fields: [
      { id: "fld_name", name: "name", type: "string", required: true, personal: true },
      { id: "fld_due", name: "due", type: "date", required: true, personal: false },
    ],
  },
  "actions/rentals.ts": `import { boolean, defineAction, text } from "@unpublished/sdk";
    export const check = defineAction("rental.check", { summary: "Says whether a rental is late", risk: "low",
      input: { rental: text({ required: true }) }, output: { late: boolean({ required: true }), now: text() },
      async run(ctx, { rental }) {
        const { due } = await ctx.data("rental").get(rental);
        return { late: due < ctx.now.slice(0, 10), now: ctx.now };
      } });
    export const slow = defineAction("rental.slow", { summary: "Ends when it may", risk: "low", writes: ["rental"],
      input: {}, output: { id: text() },
      async run(ctx) {
        await globalThis.idsTest.wait;
        return { id: (await ctx.data("rental").create({ name: "Slow", due: "2026-01-05" })).id };
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const clerk = defineRole("clerk", {
      grants: [allow("rental.create"), allow("rental.read"), allow("rental.check")] });`,
});
const rental = { name: "Zoé", due: "2027-01-05" };
const start = "2026-01-05T09:00:00.000Z";

/** A new app, with a connection of the test to its database. */
async function opened(): Promise<{ app: TestApp; database: Database }> {
  const known = await databasesOfTheKit();
  const app = await testApp(folder);
  const name = (await databasesOfTheKit()).find((one) => !known.includes(one)) ?? assert.fail("No database");
  const { password, database: _, ...server } = setup;
  const database = await openDatabase({ ...server, name, password: { reveal: () => password }, tls: false });
  return { app, database };
}

/** Each time and each ID that stands in these tables, in a fixed order. */
async function savedIn(database: Database, workspace: string) {
  const all = (table: string, by: string, time: string) =>
    database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom(table).select([by, time]).where("workspace_id", "=", workspace).orderBy(by), {
        ...{ [by]: "id", [time]: "datetime" },
      }),
    );
  return {
    members: await all("sys_member", "id", "created_at"),
    roles: await all("sys_member_role", "member_id", "given_at"),
    commits: await all("sys_commit", "id", "at"),
  };
}

test("S-053.1: a rental is late on the day after, and the time stands still until the test sets it", async () => {
  const { app, database } = await opened();
  try {
    const shop = await app.workspace();
    const ana = await shop.member({ roles: ["clerk"] });
    const { id } = await ana.run("rental.create", rental);
    assert.deepEqual(await ana.run("rental.check", { rental: id }), { late: false, now: start });
    app.clock.set("2027-01-06T09:00:00.000Z");
    assert.deepEqual(await ana.run("rental.check", { rental: id }), { late: true, now: "2027-01-06T09:00:00.000Z" });
    await shop.member({ roles: ["clerk"] });
    const { id: later } = await ana.run("rental.create", rental);
    // The workspace has the number 1. Its first request made Ana, and the second one the first rental.
    const [first, last] = ["019b8d62-7a80-7000-8040-", "01a2ea3a-0280-7000-8040-"];
    const [then, now] = [start, "2027-01-06T09:00:00.000Z"];
    assert.deepEqual(
      [shop.id, ana.member, id, later],
      [`${first}000000000000`, `${first}000000400000`, `${first}000000800001`, `${last}000001800001`],
    );
    assert.deepEqual(await savedIn(database, shop.id), {
      members: [
        { id: `${first}000000400000`, created_at: then },
        { id: `${last}000001400000`, created_at: now },
      ],
      roles: [
        { member_id: `${first}000000400000`, given_at: then },
        { member_id: `${last}000001400000`, given_at: now },
      ],
      commits: [
        // Adding a member is an entry too, with the second ID of its request.
        { id: `${first}000000400001`, at: then },
        { id: `${first}000000800000`, at: then },
        { id: `${last}000001400001`, at: now },
        { id: `${last}000001800000`, at: now },
      ],
    });
    const records = await database.read(shop.id, ({ build, rows }) =>
      rows(build.selectFrom("rental").select(["id", "created_at"]).where("workspace_id", "=", shop.id).orderBy("id"), {
        ...{ id: "id", created_at: "datetime" },
      }),
    );
    assert.deepEqual(records, [
      { id, created_at: then },
      { id: later, created_at: now },
    ]);
  } finally {
    await database.close();
  }
});

/** The first of two requests at once ends last. Then one that is refused, and one more. */
async function idsOf({ system }: TestWorkspace): Promise<readonly unknown[]> {
  const mayEnd = Promise.withResolvers<void>();
  shared.wait = mayEnd.promise;
  const slow = system.run("rental.slow", {});
  const quick = await system.run("rental.create", rental);
  mayEnd.resolve();
  const ended = await slow;
  assert.equal((await system.tryRun("rental.create", {})).ok, false);
  return [ended["id"], quick["id"], (await system.run("rental.create", rental))["id"]];
}

test("RFC 33 rule 12: two runs make the same IDs, by the order of the calls, and a refused request uses its number", async () => {
  const last = ["000000400001", "000000800001", "000001000001"];
  for (let run = 1; run <= 2; run += 1) {
    const app = await testApp(folder);
    assert.deepEqual(
      await idsOf(await app.workspace()),
      last.map((end) => `019b8d62-7a80-7000-8040-${end}`),
      `Run ${run}`,
    );
  }
});

test("(S) RFC 33 rule 12: 100 requests in Birch change no ID in Acme, and they have none in common", async () => {
  const app = await testApp(folder);
  const [acme, birch] = [await app.workspace(), await app.workspace()];
  const inBirch: unknown[] = [];
  for (let request = 0; request < 100; request += 1) {
    inBirch.push((await birch.system.run("rental.create", rental))["id"]);
  }
  const inAcme = await idsOf(acme);
  assert.deepEqual(
    inAcme,
    ["000000400001", "000000800001", "000001000001"].map((end) => `019b8d62-7a80-7000-8040-${end}`),
  );
  assert.equal(new Set([...inAcme, ...inBirch, acme.id, birch.id]).size, 105);
});

test("(S) RFC 33 rule 14: a test cannot choose the ID or the time of a member", async () => {
  const shop = await (await testApp(folder)).workspace();
  const chosen = { id: "019b0000-0000-7000-8000-000000000001", now: "2000-01-01T00:00:00.000Z" };
  const { member } = await shop.member({ roles: [], ...chosen });
  assert.equal(member, "019b8d62-7a80-7000-8040-000000400000");
});
