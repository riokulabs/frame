# Test a plugin

A plugin is tested in an app that enables it, with the same kit as the app: a real database, people with roles, and jobs that run when you say so.

```ts title="tests/plugins.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));
const invoice = {
  customer: "Harbor",
  email: "harbor@example.com",
  total: { amount: "120.00", currency: "EUR" },
  due: "2026-02-01",
};

test("the board shows what still counts, and only to who may read it", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["reader"] });
  await ana.run("board.notice.create", { text: "Lunch at 12", until: "2026-01-05" });
  await ana.run("board.notice.create", { text: "Over", until: "2026-01-04" });
  assert.deepEqual(await (await ana.get("/board")).json(), [{ text: "Lunch at 12", until: "2026-01-05" }]);

  const ben = await company.member({ roles: ["accountant"] });
  assert.equal((await ben.get("/board")).status, 403);
});

test("a customer has three open invoices at most", async () => {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  for (let count = 0; count < 3; count += 1) {
    await ana.run("invoice.create", invoice);
  }
  const fourth = await ana.post("/api/v1/invoices", { body: invoice });
  assert.partialDeepStrictEqual(await fourth.json(), { status: 409, hook: "limits.open-invoices" });
});

test("a letter is sent once it is saved", async () => {
  const ana = await (await app.workspace()).member({ roles: ["writer"] });
  assert.equal((await ana.post("/letters", { body: { text: "Hello" } })).status, 200);
  assert.deepEqual(await app.settle(), []);
  assert.ok(app.logged.some(({ text }) => text === "a letter is sent"));
});

test("the diary has each change of an invoice, with the fields that it may know", async () => {
  const { system } = await app.workspace();
  const { id } = await system.run("invoice.create", invoice);
  await system.run("invoice.update", { id, customer: "Port", version: 1 });
  assert.deepEqual(await app.settle(), []);
  const [entry] = await system.find({ from: "diary.entry" });
  assert.partialDeepStrictEqual(entry, { invoice: id, change: 2, fields: "customer" });
});

test("only a role that names the added field sees it", async () => {
  const company = await app.workspace();
  const { id } = await company.system.run("invoice.create", { ...invoice, labels_color: "red" });
  const paul = await company.member({ roles: ["painter"] });
  const ana = await company.member({ roles: ["accountant"] });
  assert.equal((await paul.get("invoice", String(id)))["labels_color"], "red");
  assert.equal("labels_color" in (await ana.get("invoice", String(id))), false);
});
```

These are the plugins of the pages before this one. The page about [tests](../working/tests.md) has everything else: people, the clock, jobs and the log.

## What to test

- **Somebody without the right.** Your plugin runs in apps that you do not know, with roles that you do not know.
- **A record that the caller may not see,** in each route with `runsAs`: there, nobody but you looks at that.
- **Both databases,** if you want apps with either to use it: see [on which database](../working/tests.md#on-which-database).

## The app for the tests

If the plugin has a repository of its own, make a small app in it, such as `tests/app/`, with an `app.config.json`, a role and the collections that your plugin needs from an app. Link the plugin into its `node_modules/`, as [an app does](./using.md#add-one), and run `npx fw-dev resolve` in it.

It needs no `migrations/`: without them, the tables of a test are made from the schema.

## What a test cannot do yet

- **`start` and `stop` do not run in a test.** Keep them small, and look at them with `npx fw-dev dev`.
- **`fake` does not take a service or a singleton of a plugin.** A test cannot call another program either. So let the address of that program be a setting, and keep the code that calls it apart from the code that decides.

## Related

- [Write a plugin](./writing.md) · [Tests](../working/tests.md)
