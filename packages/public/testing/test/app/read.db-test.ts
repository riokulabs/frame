// A test reads what an action has saved, with the rights of whoever asks (RFC 33 rule 16, S-053.1).
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { ActionError, type TestApp, type TestClient, testApp } from "@unpublished/testing";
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
        await ctx.data("ticket").create({ title: "Lost" });
        throw new Error("no");
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const red = defineRole("red", { grants: [allow("ticket.read", {
      fields: ["title", "team"], where: ({ record }) => record.team.eq("red") })] });
    export const none = defineRole("none", { grants: [allow("ticket.create")] });`,
};
const nobodyHas = "019b0000-0000-7000-8000-000000000404";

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
async function refusalOf(run: () => Promise<unknown>) {
  const error = await run().then(
    () => assert.fail("It was not refused."),
    (thrown: unknown) => thrown,
  );
  assert.ok(error instanceof ActionError, String(error));
  return { code: error.code, message: error.message, fields: error.fields };
}
const idsOf = async (client: TestClient, question: object = {}) =>
  (await client.find({ from: "ticket", ...question })).records.map(({ id }) => id);

test("S-053.1: a record that an action saved is there by its ID and in a list, with all its fields for system", async () => {
  const { shop, door, lamp, other, phone } = await desk();
  const found = await shop.system.get("ticket", door);
  const at = "2026-01-05T09:00:00.000Z";
  assert.deepEqual(found, {
    ...{ id: door, version: 1, title: "Door", team: "red", secret: "s3" },
    ...{ createdAt: at, createdBy: null, updatedAt: at, updatedBy: null },
  });
  const page = await shop.system.find({ from: "ticket", where: { field: "id", op: "eq", value: door } });
  assert.deepEqual(page, { records: [found], more: false });
  assert.deepEqual((await idsOf(shop.system)).sort(), [door, lamp, other, phone].sort());
  assert.deepEqual(await shop.system.get("ticket", door, { select: ["title"] }), {
    id: door,
    version: 1,
    title: "Door",
  });
});

test("(S) S-053.1: a member gets exactly the half that they may read, and nothing tells of the others", async () => {
  const { red, door, phone } = await desk();
  const page = await red.find({ from: "ticket", sort: ["title"], limit: 2 });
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

test("(S) S-053.1: a hidden record, one of another workspace and one that nobody has give the same answer", async () => {
  const [{ red, lamp }, elsewhere] = [await desk(), await desk()];
  const answers = [];
  for (const id of [lamp, elsewhere.door, nobodyHas]) {
    answers.push(await refusalOf(() => red.get("ticket", id)));
    assert.deepEqual(await red.find({ from: "ticket", where: { field: "id", op: "eq", value: id } }), {
      ...{ records: [], more: false },
    });
  }
  const same = { code: "data.not_found", message: "There is no such record.", fields: undefined };
  assert.deepEqual(answers, [same, same, same]);
});

test("S-053.1: two pages that sort by the same value have each record once", async () => {
  const { shop, door, lamp, other, phone } = await desk();
  const question = { from: "ticket", sort: ["title"], limit: 1 };
  const seen: string[] = [];
  let page = await shop.system.find(question);
  seen.push(...page.records.map(({ id }) => id));
  while (page.next !== undefined && seen.length < 10) {
    page = await shop.system.find({ ...question, after: page.next });
    seen.push(...page.records.map(({ id }) => id));
  }
  assert.deepEqual([seen.slice(0, 2).sort(), seen.slice(2), page.more], [[door, other].sort(), [lamp, phone], false]);
});

test("S-053.1: what a failed action saved is not there", async (t) => {
  const { system } = await app.workspace();
  t.mock.method(process.stderr, "write", () => true);
  assert.equal((await system.tryRun("ticket.fail", {})).ok, false);
  assert.deepEqual(await system.find({ from: "ticket" }), { records: [], more: false });
});

test("S-053.1: a refused question is an ActionError with its code and fields, and a closed app an error at once", async () => {
  const own = await testApp(await folderWith(files));
  const shop = await own.workspace();
  const wrong = { from: "ticket", where: { field: "titel", op: "eq", value: "Door" } };
  const refusal = await refusalOf(() => shop.system.find(wrong));
  assert.deepEqual([refusal.code, refusal.fields?.length], ["input.invalid", 1]);
  const none = await shop.member({ roles: ["none"] });
  assert.equal((await refusalOf(() => none.find({ from: "ticket" }))).code, "access.denied");
  assert.equal((await refusalOf(() => none.get("ticket", nobodyHas))).code, "access.denied");
  await own.close();
  await assert.rejects(shop.system.find({ from: "ticket" }), /closed/);
  await assert.rejects(shop.system.get("ticket", nobodyHas), /closed/);
});
