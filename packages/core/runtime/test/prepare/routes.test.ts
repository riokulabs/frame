// The routes of an app when it is prepared: from which files they come, and what is wrong with them.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type PrepareOptions, prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated, production } from "../support/example-app.ts";

const sdk = join(import.meta.dirname, "../../../../public/sdk");
const imports = 'import { allow, defineRole, route } from "@unpublished/sdk";';

async function prepared(files: Readonly<Record<string, string>>, environment: object = {}, options?: PrepareOptions) {
  const code = Object.entries(files).map(([file, text]) => [file, `${imports}\n${text}`]);
  const folder = await appWith({ ...example, "package.json": { type: "module" }, ...Object.fromEntries(code) });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(sdk, join(folder, "node_modules/@unpublished/sdk"));
  return prepareApp(await migrated(folder), { ...address, ...environment }, options);
}
const shown = (
  problems: readonly { readonly code: string; readonly message: string; readonly where: readonly unknown[] }[],
) => problems.map(({ code, message, where }) => [code, message, where]);

test("a route may stand in each folder with code", async () => {
  const outcome = await prepared({
    "routes/tickets/list.ts": 'export const list = route("GET /tickets", { handle: () => "" });',
    "access/roles.ts": `export const agent = defineRole("agent", { grants: [allow("ticket.read")] });
      export const roles = route("GET /roles", { roles: ["agent"], handle: () => "" });`,
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual(
    outcome.value.entries.entries.map(({ kind, name, owner, file }) => [kind, name, owner, file]),
    [
      ["route", "GET /roles", "app", "access/roles.ts"],
      ["route", "GET /tickets", "app", "routes/tickets/list.ts"],
    ],
  );
  assert.deepEqual(shown(outcome.value.notes), [
    ["route.for_all_members", "Every member can call these routes: GET /tickets.", ["routes/tickets/list.ts"]],
  ]);
});

test("what would have no effect is a problem, and wrong routes are named beside wrong roles", async () => {
  const lost = await prepared({
    "routes/a.ts": `export const one = route("GET /one", { handle: () => "" });
      route("GET /two", { handle: () => "" });`,
  });
  const noRoute = await prepared({ "routes/a.ts": "export const guard = () => 1;" });
  assert.ok(!noRoute.ok);
  assert.deepEqual(shown(noRoute.problems), [
    [
      "app.unexpected_file",
      'This file exports "guard", and no function of the framework gave that, so it would have no effect.',
      ["routes/a.ts"],
    ],
  ]);
  assert.ok(!lost.ok);
  assert.deepEqual(shown(lost.problems), [
    [
      "route.invalid",
      'This file defines the route "GET /two", and no file exports it, so it would have no effect.',
      ["routes/a.ts"],
    ],
  ]);
  const both = await prepared({
    "routes/a.ts": 'export const one = route("GET /.one", { handle: () => "" });',
    "access/roles.ts": 'export const agent = defineRole("agent", { grants: [allow("ticket.reed")] });',
  });
  assert.ok(!both.ok);
  assert.deepEqual(
    both.problems.map(({ code }) => code),
    ["access.invalid_rule", "route.taken"],
  );
});

test("an open route is named in production too, and in a check", async () => {
  const files = {
    "routes/hello.ts": 'export const hello = route("GET /hello", { from: "anyone", handle: () => "" });',
  };
  const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };
  for (const known of [await prepared(files, inProduction), await prepared(files, {}, { outside: false })]) {
    assert.ok(known.ok, JSON.stringify(known));
    const open = known.value.warnings.flatMap(({ code, where }) => (code === "route.open" ? [where] : []));
    assert.deepEqual(open, [["routes/hello.ts"]]);
  }
});

test("an action cannot call the action of a route, which runs only at its address", async () => {
  const outcome = await prepared({
    "routes/close.ts": `export const close = route("POST /close", {
      writes: ["ticket"], action: "ticket.shut", handle: () => {} });`,
    "actions/all.ts": `import { defineAction } from "@unpublished/sdk";
      export const all = defineAction("ticket.all", { summary: "A test", input: {}, output: {}, risk: "low",
        calls: ["ticket.shut"], run: async (ctx) => ctx.run("ticket.shut", {}) });`,
  });
  assert.ok(!outcome.ok);
  assert.deepEqual(shown(outcome.problems), [
    [
      "action.forbidden_call",
      "ticket.all calls ticket.shut, which runs only at the address of its route.",
      ["actions/all.ts"],
    ],
  ]);
});

test("(S) a rule with roles whose address has a slip stops the start, and one without is told", async () => {
  const withRule = (options: string) =>
    prepared({
      "routes/internal.ts": `import { around } from "@unpublished/sdk";
        export const guard = around("/internl/*", ${options});
        export const right = around("/internal/*", { roles: ["core.owner"] });
        export const stats = route("GET /internal/stats", { handle: () => "" });`,
    });
  const refused = await withRule('{ roles: ["core.owner"] }');
  assert.ok(!refused.ok);
  const code = "around.fits_nothing";
  assert.deepEqual(shown(refused.problems), [
    [code, 'The rule around "/internl/*" fits no route, so its roles protect nothing.', ["routes/internal.ts"]],
  ]);
  const told = await withRule('{ limit: "5 per minute" }');
  assert.ok(told.ok, JSON.stringify(told));
  assert.equal(told.value.notes.filter((note) => note.code === code).length, 1);
});
