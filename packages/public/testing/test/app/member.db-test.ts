// A test asks as a member with certain roles (RFC 33 rule 14).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Database, openDatabase } from "@unpublished/database";
import { type TestApp, type TestClient, testApp } from "@unpublished/testing";
import { folderWith } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": {
    ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
    fields: [{ id: "fld_due", name: "due", type: "date", required: true, personal: false }],
  },
  "actions/check.ts": `import { boolean, defineAction, text } from "@unpublished/sdk";
    export const check = defineAction("rental.check", { summary: "Says whether a rental is late", risk: "low",
      input: { rental: text({ required: true }) }, output: { late: boolean({ required: true }) },
      async run(ctx, { rental }) {
        const { due } = await ctx.data.rental.get(rental);
        return { late: due < ctx.now.slice(0, 10) };
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const clerk = defineRole("clerk", { grants: [allow("rental.create")] });
    export const lead = defineRole("lead", { grants: [allow("rental.check"), allow("rental.read")] });`,
};

let app: TestApp;
let database: Database;
before(async () => {
  app = await testApp(await folderWith(files));
  const [name = ""] = await databasesOfTheKit();
  const { password, database: _, ...server } = setup;
  database = await openDatabase({ ...server, name, password: { reveal: () => password }, tls: false });
});
after(() => database.close());

const rental = { due: "2020-01-05" };
/** What each of the two actions says to this one: "done", or the code. */
async function mayDo(client: TestClient, id: unknown): Promise<readonly string[]> {
  const answers = [await client.tryRun("rental.create", rental), await client.tryRun("rental.check", { rental: id })];
  return answers.map((answer) => (answer.ok ? "done" : answer.code));
}

test("RFC 33 rule 14: each member may do what their roles allow, and with two roles both", async () => {
  const { system, member } = await app.workspace();
  const { id } = await system.run("rental.create", rental);
  const denied = "access.denied";
  const expected: readonly [readonly string[], readonly string[]][] = [
    [["clerk"], ["done", denied]],
    [["lead"], [denied, "done"]],
    [
      ["clerk", "lead"],
      ["done", "done"],
    ],
    [
      ["clerk", "clerk"],
      ["done", denied],
    ],
    [[], [denied, denied]],
    // An owner has no right to a record of the app (RFC 38 rule 9).
    [["core.owner"], [denied, denied]],
  ];
  for (const [roles, says] of expected) {
    assert.deepEqual(await mayDo(await member({ roles }), id), says, roles.join());
  }
});
