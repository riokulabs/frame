// The answers of a real app and what it stores are compared (RFC 33 rules 28 to 31 and 64). Both setups are the same server,
// and the code of the app answers by the setup, so each difference is one that the test put there.
import assert from "node:assert/strict";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkConformance } from "@unpublished/testing";
import { folderWith, packages, temporary } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

const file = join(temporary, "both.json");
writeFileSync(file, JSON.stringify([setup, setup]));
process.env["APP_TEST_SETUPS_FILE"] = file;

const action = (name: string, output: string, code: string) => `
  export const ${name} = defineAction("ticket.${name}", { summary: "An action of a test", risk: "low", input: {},
    output: { ${output} }, writes: ["ticket"], async run(ctx) { ${code} } });`;

async function checked(tests: string) {
  const folder = await folderWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: [] },
    "schema/ticket.json": {
      ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
      fields: [
        { id: "fld_title", name: "title", type: "string", required: true, personal: false },
        { id: "fld_number", name: "number", type: "number", unique: true },
      ],
    },
    "actions/desk.ts": `import { randomUUID } from "node:crypto";
      import { defineAction, text } from "@unpublished/sdk";
      const on = process.env.APP_TEST_SETUP;
      ${action("stores", "", `await ctx.data.ticket.create({ title: "Door " + on }); return {};`)}
      ${action("names", "key: text({ required: true })", "return { key: randomUUID() };")}`,
    "routes/desk.ts": `import { route, text } from "@unpublished/sdk";
      const letters = process.env.APP_TEST_SETUP === "1" ? ["a", "b"] : ["b", "a"];
      export const list = route("GET /letters", { from: "anyone", query: { page: text() }, handle: () => letters });
      export const pieces = route("GET /pieces", { from: "anyone", handle: () => new Response(new ReadableStream({
        start: (all) => { all.enqueue(new TextEncoder().encode(letters[0])); all.close(); },
      })) });`,
    "tests/desk.test.ts": `import assert from "node:assert/strict";
      import { join } from "node:path";
      import { test } from "node:test";
      import { testApp } from "@unpublished/testing";
      const app = await testApp(join(import.meta.dirname, ".."));
      ${tests}`,
  });
  symlinkSync(join(packages, "public/testing"), join(folder, "node_modules/@unpublished/testing"));
  return checkConformance(folder);
}

test("S-053.1: a test that writes, changes and reads records in pages passes, also with an ID by chance and an answer in pieces", async () => {
  const { problems, untested, tried } = await checked(`test("writes", async () => {
    const { system, stranger } = await app.workspace();
    const { id } = await system.run("ticket.create", { title: "Door" });
    await system.run("ticket.create", { title: "Lamp" });
    await system.run("ticket.update", { id, title: "Gate", version: 1 });
    await system.run("ticket.names", {});
    const { records, next } = await system.find({ from: "ticket", limit: 1 });
    assert.equal(records.length, 1);
    assert.equal((await system.find({ from: "ticket", limit: 1, after: next })).records.length, 1);
    assert.match(await (await stranger.get("/pieces")).text(), /^[ab]$/);
  });
  test("closes", async () => {
    const { system } = await app.workspace();
    await system.run("ticket.create", { title: "Door" });
    await app.close();
  });`);
  assert.deepEqual([problems, untested, tried.requests], [[], [], 8]);
  assert.deepEqual(await databasesOfTheKit(), []);
});

test("S-053.1: rows that differ behind the same answer are found, and an address in a test that looks only at the status", async () => {
  const { result, problems } = await checked(`test("stores", async () => {
    await (await app.workspace()).system.run("ticket.stores", {});
  });
  test("lists", async () => {
    const answer = await (await app.workspace()).stranger.get("/letters?page=1");
    assert.equal(answer.status, 200);
  });`);
  assert.equal(result, "failed");
  assert.deepEqual(
    problems.map(({ code, where }) => [code, where]),
    [
      ["conformance.different", ["GET /letters"]],
      ["conformance.different", ['app: collections["ticket"]']],
    ],
  );
  const [lists = "", stores = ""] = problems.map(({ message }) => message);
  assert.match(lists, /^Test: desk\.test\.ts, "lists", call 1$/m);
  assert.match(lists, /"body": \["a", "b"\]/);
  assert.match(lists, /"body": \["b", "a"\]/);
  assert.match(stores, /^What is stored of ticket differs\.$/m);
  assert.match(stores, /"title": "Door 1"/);
  assert.match(stores, /"title": "Door 2"/);
});
