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

test("a route may stand in each folder with code, and nothing else names it", async () => {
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

test("all files that cannot be used are named in one run", async () => {
  const outcome = await prepared({
    "routes/a.ts": "export const helper = () => 1; export const other = 2;",
    "routes/b.ts": 'throw new Error("no");',
    "routes/c.ts": 'export const agent = defineRole("agent", { grants: [allow("ticket.read")] });',
    "routes/d.ts": "",
  });
  assert.ok(!outcome.ok);
  assert.deepEqual(
    outcome.problems.map(({ code, where: [first] }) => [code, first]),
    [
      ["app.load_failed", "routes/b.ts"],
      ["app.unexpected_file", "routes/c.ts"],
      ["app.load_failed", "routes/d.ts"],
      ["app.unexpected_file", "routes/a.ts"],
    ],
  );
  assert.equal(outcome.problems[3]?.message, 'routes/a.ts exports "helper", "other", and that is no route.');
});

test("a route that no file exports is a problem, and so are wrong routes beside wrong roles", async () => {
  const lost = await prepared({
    "routes/a.ts": `export const one = route("GET /one", { handle: () => "" });
      route("GET /two", { handle: () => "" });`,
  });
  assert.ok(!lost.ok);
  assert.deepEqual(shown(lost.problems), [
    ["route.invalid", 'This file defines the route "GET /two", and no file in routes/ exports it.', ["routes/a.ts"]],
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

test("an open route stops a start in production, and a check alone only names it", async () => {
  const files = {
    "routes/hello.ts": 'export const hello = route("GET /hello", { from: "anyone", handle: () => "" });',
  };
  const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };
  const refused = await prepared(files, inProduction);
  assert.ok(!refused.ok);
  assert.deepEqual(
    refused.problems.map(({ code, where }) => [code, where]),
    [["route.open_not_ready", ["routes/hello.ts"]]],
  );
  const checked = await prepared(files, {}, { outside: false });
  assert.ok(checked.ok, JSON.stringify(checked));
  assert.deepEqual(
    checked.value.warnings.flatMap(({ code, where }) => (code === "route.open" ? [where] : [])),
    [["routes/hello.ts"]],
  );
});
