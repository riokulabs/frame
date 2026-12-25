// The singletons of an app when it is prepared: their names, and whether their secrets are there.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { SingletonDefinition } from "@unpublished/contracts";
import { type PrepareOptions, prepareApp } from "@unpublished/runtime";
import { appWith } from "../support/example-app.ts";

const sdk = join(import.meta.dirname, "../../../../public/sdk");
const given = globalThis as unknown as { search: SingletonDefinition };

async function prepared(code: string, environment?: Record<string, string>, options?: PrepareOptions) {
  const folder = await appWith({
    "app.config.json": { app: "helpdesk", plugins: [] },
    "package.json": { type: "module" },
    ".env": "APP__CORE__ENVIRONMENT=development\nIN_ENV_FILE=hunter2\n",
    "services/clients.ts": `import { service, singleton } from "@unpublished/sdk"; const create = () => { throw new Error("made"); };\n${code}`,
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(sdk, join(folder, "node_modules/@unpublished/sdk"));
  return prepareApp(folder, environment, options);
}
const said = (outcome: Awaited<ReturnType<typeof prepared>>) =>
  outcome.ok ? [] : outcome.problems.map(({ code, message }) => [code, message]);

test("(S) a secret that is missing stops the start, and so do two with one name, a wrong form and one that is not exported", async () => {
  const search = `export const search = singleton("search", { secrets: { url: "env:IN_ENV_FILE" }, create });
    Object.assign(globalThis, { search });`;
  const found = await prepared(search);
  assert.ok(found.ok, JSON.stringify(found));
  // From now on, no text with it is shown.
  assert.deepEqual([found.value.app.holdsSecret("at hunter2"), found.value.notFollowed], [true, []]);
  const missing = `export const one = singleton("one", { secrets: { url: "env:GONE", key: "file:/not/there" }, create });
    export const two = singleton("two", { secrets: { url: "env:GONE_TOO" }, create });`;
  assert.deepEqual(said(await prepared(missing)), [
    ["settings.secret_missing", 'The singleton one does not get its secret "url": there is no such variable.'],
    ["settings.secret_missing", 'The singleton one does not get its secret "key": there is no such file.'],
    ["settings.secret_missing", 'The singleton two does not get its secret "url": there is no such variable.'],
  ]);
  // A check reads nothing from outside, and says so.
  const checked = await prepared(missing, {}, { outside: false });
  assert.ok(checked.ok, JSON.stringify(checked));
  assert.deepEqual(checked.value.notFollowed, [
    "singleton one: secrets.url",
    "singleton one: secrets.key",
    "singleton two: secrets.url",
  ]);
  const wrong = `export const [a, b] = [service("same", () => ({})), singleton("same", { create })];
    export const text = singleton("text", { secrets: { key: "hunter3" as never }, create });
    export const none = singleton("none", {} as never);`;
  assert.deepEqual(said(await prepared(wrong)), [
    ["service.invalid", "The singleton none has no function create."],
    ["service.invalid", 'The singleton text does not say where to find its secret "key".'],
    ["service.taken", '2 services have the name "same".'],
  ]);
  assert.deepEqual(
    said(await prepared('export const kept = singleton("kept", { create }); singleton("lost", { create });')),
    [
      [
        "service.invalid",
        'This file defines the singleton "lost", and no file exports it, so it would have no effect.',
      ],
    ],
  );
  // The first app here has loaded the file, so what it exports is there. With variables of its own, nobody reads .env.
  const fakes = [{ singleton: given.search, given: {} }];
  const again = { APP__CORE__ENVIRONMENT: "development" };
  assert.equal((await prepareApp(found.value.app.folder, again)).ok, false);
  assert.equal((await prepareApp(found.value.app.folder, again, { fakes })).ok, true);
});
