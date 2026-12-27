// A test reads what an action has saved, with the rights of whoever asks (RFC 33 rule 16, S-053.1).
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { type TestApp, testApp } from "@unpublished/testing";
import { folderWith } from "../support/folder.ts";

const field = (name: string) => ({ id: `fld_${name}`, name, type: "string", required: false, personal: false });
const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "helpdesk", plugins: [] },
  "schema/ticket.json": {
    ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
    fields: ["title", "team", "secret"].map(field),
  },
  "actions/fail.ts": `import { defineAction } from "@unpublished/sdk";
    export const fail = defineAction("ticket.fail", { summary: "Saves, and then fails", input: {}, output: {}, risk: "low",
      writes: ["ticket"], async run(ctx) {
        await ctx.data.ticket.create({ title: "Lost" });
        throw new Error("no");
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const red = defineRole("red", { grants: [allow("ticket.read", {
      fields: ["title", "team"], where: ({ record }) => record.team.eq("red") })] });
    export const none = defineRole("none", { grants: [allow("ticket.create")] });`,
};

let app: TestApp;
before(async () => {
  app = await testApp(await folderWith(files));
});

/** Four tickets, two of them of the red team. Two have the same title. */
async function desk() {
  const shop = await app.workspace();
  const ids: string[] = [];
  for (const [title, team] of [
    ["Door", "red"],
    ["Lamp", "blue"],
    ["Door", "blue"],
    ["Phone", "red"],
  ]) {
    ids.push(String((await shop.system.run("ticket.create", { title, team, secret: "s3" }))["id"]));
  }
  const [door = "", lamp = "", other = "", phone = ""] = ids;
  return { shop, red: await shop.member({ roles: ["red"] }), door, lamp, other, phone };
}

test("(S) S-053.1: a member gets exactly the half that they may read, and nothing tells of the others", async () => {
  const { red, door, phone } = await desk();
  const page = await red.page({ from: "ticket", sort: ["title"], limit: 2 });
  assert.deepEqual(
    page.records.map(({ id }) => id),
    [door, phone],
  );
  assert.deepEqual([page.more, "next" in page], [false, false]);
  // The field that they may not read is not there, also when they ask for it.
  for (const record of [...page.records, await red.get("ticket", door)]) {
    assert.deepEqual(["title" in record, "secret" in record], [true, false]);
  }
  const asked = await red.get("ticket", door, { select: ["title", "secret"] }).catch((error: unknown) => error);
  assert.doesNotMatch(JSON.stringify(asked), /s3/);
});
