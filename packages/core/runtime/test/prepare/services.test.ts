// What stops the start of an app: services that nobody could use, or that somebody would take for another one.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

test("two services with one name, one that nobody exports, and one with a wrong name are named with their files", async () => {
  const start = 'import { service } from "@unpublished/contracts"; const make = () => ({ go: () => 1 });';
  const problemsOf = async (files: Readonly<Record<string, string>>) => {
    const code = Object.entries(files).map(([file, text]) => [`services/${file}`, `${start}\n${text}`]);
    const folder = await appWith({ ...example, "package.json": { type: "module" }, ...Object.fromEntries(code) });
    mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
    symlinkSync(join(import.meta.dirname, "../../../contracts"), join(folder, "node_modules/@unpublished/contracts"));
    const outcome = await prepareApp(await migrated(folder), address);
    return outcome.ok ? [] : outcome.problems.map(({ code: name, where, message }) => [name, ...where, message]);
  };
  const files = {
    "a.ts": 'export const price = service("price", make);',
    "b.ts": 'export const other = service("price", make); export const wrong = service("A price", make);',
  };
  assert.deepEqual(await problemsOf(files), [
    ["service.invalid", "services/b.ts", 'A service has the name "A price".'],
    ["service.taken", "services/a.ts", "services/b.ts", '2 services have the name "price".'],
  ]);
  assert.deepEqual(await problemsOf({ "a.ts": 'const lost = service("lost", make); export const help = make;' }), [
    [
      "app.unexpected_file",
      "services/a.ts",
      'This file exports "help", and no function of the framework gave that, so it would have no effect.',
    ],
    [
      "service.invalid",
      "services/a.ts",
      'This file defines the service "lost", and no file exports it, so it would have no effect.',
    ],
  ]);
});
