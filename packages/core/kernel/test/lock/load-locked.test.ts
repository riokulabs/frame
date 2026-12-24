import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { LockDifference } from "@unpublished/contracts";
import { loadApp, lockApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import {
  appWith,
  helpdesk,
  helpdeskLock,
  type Installed,
  lockOf,
  nameOfFile,
  plugin,
  providers,
  ranIn,
  survey,
} from "../support/lockable-apps.ts";
import { writeFiles } from "../support/plugin-folders.ts";

/** Its plugins have no code that fits their manifests, so one that passes the lock file fails at the next step. */
async function problemsOf(app: string) {
  const result = await loadApp(app, development);
  assert.deepEqual(Object.keys(result), ["ok", "problems"]);
  return result.ok ? [] : result.problems;
}
const codesOf = async (app: string) => [...new Set((await problemsOf(app)).map(({ code }) => code))];
const passed = ["plugin.load_failed"];

const mismatch = (plugins: string[], differences: LockDifference[]) => [
  {
    code: "app.lock_mismatch",
    plugins,
    differences,
    message: ["The app is not what its lock file records.", ...differences.map(({ text }) => text)].join("\n"),
    where: [nameOfFile],
    fix: "if you want this, lock the app and commit the file. Otherwise install what it records.",
  },
];
const chosen = (recorded: boolean, found: boolean): LockDifference => ({
  capability: "comm.notify",
  place: "chosen",
  kind: "changed",
  recorded,
  found,
  text: `comm.notify: chosen was ${recorded}, is ${found}`,
});
const version = (name: string, recorded: string, found: string): LockDifference => ({
  plugin: name,
  place: "version",
  kind: "changed",
  recorded,
  found,
  text: `${name}: version was "${recorded}", is "${found}"`,
});

function helpdeskWith(lock: string): string {
  const app = appWith(helpdesk, { providers });
  writeFileSync(join(app, nameOfFile), lock);
  return app;
}

test("S-013.3 an app that its lock file records is loaded, whatever the layout of the file", async () => {
  const { plugins, capabilities, format } = JSON.parse(helpdeskLock);
  for (const lock of [
    helpdeskLock,
    helpdeskLock.replaceAll("\n", "\r\n"),
    JSON.stringify({ plugins, format, capabilities }),
  ]) {
    const app = helpdeskWith(lock);
    assert.deepEqual(await codesOf(app), passed);
    assert.deepEqual(ranIn(app).sort(), Object.keys(helpdesk).sort());
    assert.equal(lockOf(app), lock);
  }
});

test("S-013.3 an app without a lock file is not loaded, and none is written", async () => {
  const app = appWith(helpdesk, { providers });
  assert.deepEqual(await problemsOf(app), [
    {
      code: "app.lock_missing",
      plugins: [],
      differences: [],
      message: "The app has no lock file.",
      where: [join(app, nameOfFile)],
      fix: "lock the app, and commit the file.",
    },
  ]);
  assert.deepEqual(readdirSync(app).sort(), ["app.config.json", "node_modules"]);
  assert.deepEqual(ranIn(app), []);
});

test("S-013.3 an app that differs from its lock file is not loaded, and every difference is named", async () => {
  const moved: LockDifference = {
    capability: "comm.notify",
    place: "provider",
    kind: "changed",
    recorded: "mail-b",
    found: "mail-a",
    text: "comm.notify moved from mail-b to mail-a",
  };
  const cases: [lock: string, plugins: string[], differences: LockDifference[]][] = [
    [helpdeskLock.replace("1.4.1", "1.4.0"), ["mail-a"], [version("mail-a", "1.4.0", "1.4.1")]],
    [helpdeskLock.replace('"provider": "mail-a"', '"provider": "mail-b"'), [], [moved]], // By hand.
    [
      helpdeskLock
        .replace('"chosen": true', '"chosen": false')
        .replace("1.4.1", "1.4.0")
        .replace('"version": "2.0.0"', '"version": "1.9.0"'),
      ["mail-a", "survey"],
      [chosen(false, true), version("mail-a", "1.4.0", "1.4.1"), version("survey", "1.9.0", "2.0.0")],
    ],
  ];
  for (const [lock, plugins, differences] of cases) {
    const app = helpdeskWith(lock);
    assert.deepEqual(await problemsOf(app), mismatch(plugins, differences));
    assert.deepEqual(ranIn(app), []);
    assert.equal(lockOf(app), lock);
  }
});

test("S-013.3 a plugin with the same version and another manifest is refused", async () => {
  const app = helpdeskWith(helpdeskLock);
  writeFiles(join(app, "node_modules/survey"), {
    "plugin.manifest.json": plugin("2.0.0", "survey", { ...survey, runsAs: { role: "survey.system" } })[1],
  });
  const role: LockDifference = {
    plugin: "survey",
    place: 'runsAs["role"]',
    kind: "new",
    found: "survey.system",
    text: 'survey: runsAs["role"] is new: "survey.system"',
  };
  assert.deepEqual(await problemsOf(app), mismatch(["survey"], [role]));
  assert.deepEqual(ranIn(app), []);
});

test("S-013.3 a choice that changes nothing is a difference too", async () => {
  const { "mail-b": _, ...oneProvider } = helpdesk;
  const plugins = Object.keys(oneProvider);
  const configure = (app: string, more: object) =>
    writeFiles(app, { "app.config.json": JSON.stringify({ app: "helpdesk", plugins, ...more }) });
  for (const isChosen of [true, false]) {
    const app = appWith(oneProvider, isChosen ? { providers } : {});
    await lockApp(app);
    configure(app, isChosen ? {} : { providers });
    assert.deepEqual(await problemsOf(app), mismatch([], [chosen(isChosen, !isChosen)]));
  }
});

test("S-013.3 a file that cannot be used refuses the app, and locking says so", async () => {
  const app = helpdeskWith("<<<<<<< ours\n");
  assert.deepEqual(await codesOf(app), ["app.lock_invalid"]);
  assert.deepEqual(ranIn(app), []);
  assert.deepEqual(await lockApp(app), { ok: true, written: true, before: "invalid", differences: [] });
  assert.deepEqual(await codesOf(app), passed);
});

test("RFC 15 rule 21: the lock file is compared after the keys and before any code", async () => {
  const badKey = appWith({ bad: plugin("1.0.0", "Bad") });
  assert.deepEqual(await codesOf(badKey), ["plugin.invalid_manifest"]);
});

test("S-013.1 locking says what changed, and the second time that nothing did", async () => {
  const app = appWith(helpdesk, { providers });
  assert.deepEqual(await lockApp(app), { ok: true, written: true, before: "missing", differences: [] });
  assert.deepEqual(await lockApp(app), { ok: true, written: false, before: "compared", differences: [] });
  writeFileSync(join(app, nameOfFile), helpdeskLock.replace("1.4.1", "1.4.0"));
  assert.deepEqual(await lockApp(app), {
    ok: true,
    written: true,
    before: "compared",
    differences: [version("mail-a", "1.4.0", "1.4.1")],
  });
  assert.equal(lockOf(app), helpdeskLock);
});

test("S-013.3 with a difference, a wrong setting is not reported yet", async () => {
  const app = appWith(helpdesk, { providers, settings: { "mail-a": { nobody: 1 } } });
  await lockApp(app);
  assert.deepEqual(await codesOf(app), ["settings.unknown"]);
  writeFileSync(join(app, nameOfFile), helpdeskLock.replace("1.4.1", "1.4.0"));
  assert.deepEqual(await codesOf(app), ["app.lock_mismatch"]);
});

test("S-013.1 a manifest with odd names and numbers is locked, and then no difference", async () => {
  const deep = `${"[".repeat(18)}${"]".repeat(18)}`; // With the manifest and the object around it, 20 levels.
  const more = `{ "10": 1e400, "9": -1e400, "__proto__": [], "deep": ${deep} }`;
  const odd: Installed = [
    '{ "type": "module" }',
    `{ "more": ${more}, "module": "./index.js", "key": "odd", "format": 1 }`,
  ];
  const app = appWith({ odd });
  await lockApp(app);
  const codes = await codesOf(app);
  assert.deepEqual(
    codes.filter((code) => code.startsWith("app.lock_")),
    [],
  );
  assert.deepEqual(ranIn(app), ["odd"]); // So nothing before the code refused it.
});
