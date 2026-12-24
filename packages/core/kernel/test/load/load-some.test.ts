import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { AppConfig, LoadedApp, LockProblem } from "@unpublished/contracts";
import { loadApp, lockApp, serviceOf, startApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

declare module "@unpublished/contracts" {
  interface Capabilities {
    "some.notify": { send: { input: { to: string }; output: { text: string } } };
    "some.clock": { now: { input: { zone: string }; output: string } };
  }
}

const notify = { "some.notify": "1.0.0" };
const settings = { type: "object", properties: { host: { type: "string" } }, required: ["host"] };
/** What stands in the manifest of each plugin, and its services as code. */
const helpdesk: Record<string, [manifest: object, services: string]> = {
  clock: [
    { provides: { "some.clock": "1.0.0" } },
    '{ "some.clock": { now: async (_, { zone }) => "noon in " + zone } }',
  ],
  "mail-a": [{ provides: notify, settings }, '{ "some.notify": { send: async () => ({ text: "a" }) } }'],
  "mail-b": [
    { provides: notify, requires: { "some.clock": "^1.0" }, settings },
    `{ "some.notify": {
      send: async (ctx, { to }) => ({ text: to + " at " + (await ctx.use("some.clock").now({ zone: "UTC" })) }),
      zone: "UTC",
    } }`,
  ],
  survey: [{ requires: { "some.notify": "^1.0" } }, "undefined"],
};
const names = Object.keys(helpdesk);
const config: AppConfig = {
  app: "helpdesk",
  plugins: names,
  providers: { "some.notify": "mail-b" },
  settings: { "mail-a": { host: "a" }, "mail-b": { host: "b" } },
};
const write = (app: string, content: object) => writeFiles(app, { "app.config.json": JSON.stringify(content) });

/** The app in a new folder, without a lock file. Each plugin writes `ran` when its code runs and `started` later. */
function helpdeskWith(changes: object = {}): string {
  const app = newFolder("app");
  write(app, { ...config, ...changes });
  for (const [key, [manifest, services]] of Object.entries(helpdesk)) {
    const { settings: _, ...inCode } = { settings: undefined, ...manifest };
    writeFiles(join(app, "node_modules", key), {
      "package.json": '{ "type": "module", "version": "1.0.0" }',
      "plugin.manifest.json": JSON.stringify({ format: 1, key, module: "./index.js", ...manifest }),
      "index.js": `import { writeFileSync } from "node:fs";
        const note = (name) => writeFileSync(new URL(name, import.meta.url), "");
        note("ran");
        export default { key: "${key}", ...${JSON.stringify(inCode)}, services: ${services}, start: () => note("started") };`,
    });
  }
  return app;
}
const thatWrote = (app: string, file: string) =>
  names.filter((name) => existsSync(join(app, "node_modules", name, file)));

async function loaded(...given: Parameters<typeof loadApp>): Promise<LoadedApp> {
  const result = await loadApp(...given);
  assert(result.ok, JSON.stringify(result));
  return result.app;
}
async function problemsOf(...given: Parameters<typeof loadApp>) {
  const result = await loadApp(...given);
  return result.ok ? [] : result.problems;
}

test("S-010.4 with an empty `only`, every problem of the whole app is found and no plugin runs", async () => {
  const cases: [changes: object, problems: [code: string, ...plugins: string[]][]][] = [
    [
      { settings: {} },
      [
        ["settings.missing", "mail-a"],
        ["settings.missing", "mail-b"],
      ],
    ],
    [{ plugins: ["mail-b", "survey"] }, [["plugin.missing_capability"]]],
    [{ plugins: ["../x"], more: 1 }, [["app.invalid_config"], ["app.invalid_config"]]],
    [{}, []],
  ];
  for (const [changes, problems] of cases) {
    const app = helpdeskWith(changes);
    const found = await problemsOf(app, {}, { only: [] });
    assert.deepEqual(
      found.map((problem) => [problem.code, ...("plugins" in problem ? problem.plugins : [])]),
      problems,
    );
    assert.deepEqual(thatWrote(app, "ran"), []);
  }
});

test("S-010.4 only the named plugins run and start, in an app that is resolved as a whole", async () => {
  const app = helpdeskWith();
  await lockApp(app);
  const { contextOf, core, holdsSecret, plugins, settingsMark, ...rest } = await loaded(app, development, {
    only: ["mail-b", "clock"],
  });
  assert.deepEqual(rest, {
    config,
    resolution: {
      capabilities: [
        { name: "some.clock", provider: "clock", version: "1.0.0" },
        { name: "some.notify", provider: "mail-b", version: "1.0.0" },
      ],
      needs: [
        { capability: "some.clock", plugin: "mail-b", range: "^1.0" },
        { capability: "some.notify", plugin: "survey", range: "^1.0" },
      ],
    },
    only: ["mail-b", "clock"],
    lock: "fits",
    mode: { mode: "development" },
    folder: app,
  });
  assert.deepEqual(
    plugins.map(({ name, key, folder }) => [name, key, folder]),
    [
      ["clock", "clock", join(app, "node_modules/clock")],
      ["mail-b", "mail-b", join(app, "node_modules/mail-b")],
    ],
  );
  const partOfApp = { contextOf, core, holdsSecret, plugins, settingsMark, ...rest };
  const run = startApp(partOfApp);
  assert.equal(await run.running, true);
  assert.deepEqual(
    [thatWrote(app, "ran"), thatWrote(app, "started")],
    [
      ["clock", "mail-b"],
      ["clock", "mail-b"],
    ],
  );
  run.stop();
  assert.deepEqual(await run.ended, []);
  await assert.rejects(serviceOf(partOfApp, "some.clock").now({ zone: "UTC" }), {
    code: "plugin.not_running",
    message: "Code outside the plugins calls some.clock, but clock, which provides it, was asked to stop.",
    fix: "finish such calls before the app is stopped.",
  });
  // The settings of all count, so the mark is that of the whole app.
  assert.equal(settingsMark, (await loaded(app, development)).settingsMark);
});

test("S-010.4 a service is called from outside like from a plugin, and one that was not loaded refuses", async () => {
  const app = helpdeskWith();
  const both = await loaded(app, {}, { only: ["mail-b", "clock"] });
  const service = serviceOf(both, "some.notify");
  assert.deepEqual(Object.keys(service), ["send"]);
  assert.deepEqual(await service.send({ to: "ada" }), { text: "ada at noon in UTC" });

  const notRunning = (caller: string, capability: string, provider: string) => ({
    code: "plugin.not_running",
    message: `${caller} calls ${capability}, but the code of ${provider}, which provides it, was not loaded.`,
    fix: `name ${provider} in "only" too.`,
  });
  const alone = await loaded(app, {}, { only: ["mail-b"] });
  await assert.rejects(
    serviceOf(alone, "some.notify").send({ to: "ada" }),
    notRunning("mail-b", "some.clock", "clock"),
  );
  await assert.rejects(
    serviceOf(alone, "some.clock").now({ zone: "UTC" }),
    notRunning("Code outside the plugins", "some.clock", "clock"),
  );
});

test("S-010.4 `config` stands in place of the file, and then no lock file is read", async () => {
  const other: AppConfig = { app: "other", plugins: ["mail-a"], settings: { "mail-a": { host: "x" } } };
  const app = helpdeskWith();
  writeFileSync(join(app, "app.config.json"), "{");
  for (const lock of [undefined, "<<<<<<< ours\n"]) {
    if (lock !== undefined) {
      writeFileSync(join(app, "plugins.lock.json"), lock);
    }
    for (const only of [undefined, ["mail-a"]]) {
      const options = only === undefined ? { config: other } : { config: other, only };
      const {
        contextOf,
        core: _c,
        holdsSecret: _h,
        plugins,
        settingsMark: _,
        ...rest
      } = await loaded(app, development, options);
      assert.deepEqual(rest, {
        config: other,
        mode: { mode: "development" },
        folder: app,
        resolution: { capabilities: [{ name: "some.notify", provider: "mail-a", version: "1.0.0" }], needs: [] },
        ...(only === undefined ? {} : { only }),
      });
      assert.equal(contextOf("mail-a").settings.get("host"), "x");
      assert.equal(plugins.length, 1);
    }
  }
  assert.deepEqual(thatWrote(app, "ran"), ["mail-a"]);
  const wrong = await problemsOf(app, {}, { config: { app: "", plugins: ["../x"] } });
  assert.deepEqual(
    wrong.map(({ code, where }) => [code, where]),
    [
      ["app.invalid_config", ["app.config.json: app"]],
      ["app.invalid_config", ["app.config.json: plugins[0]"]],
    ],
  );
});

test("S-010.4 with `only`, the lock file refuses nothing, and the app says how it stands to it", async () => {
  const app = helpdeskWith();
  const file = join(app, "plugins.lock.json");
  await lockApp(app);
  const packageJson = join(app, "node_modules/survey/package.json");
  writeFileSync(packageJson, '{ "type": "module", "version": "1.0.1" }');
  const text = 'survey: version was "1.0.0", is "1.0.1"';
  const mismatch: LockProblem = {
    code: "app.lock_mismatch",
    plugins: ["survey"],
    differences: [{ plugin: "survey", place: "version", kind: "changed", recorded: "1.0.0", found: "1.0.1", text }],
    message: `The app is not what its lock file records.\n${text}`,
    where: ["plugins.lock.json"],
    fix: "if you want this, lock the app and commit the file. Otherwise install what it records.",
  };
  const about = (code: LockProblem["code"], message: string, where: string, fix: string): LockProblem => ({
    ...{ code, plugins: [], differences: [], message, where: [where], fix },
  });
  const invalid = about("app.lock_invalid", "The file is not JSON.", `${file}:1:1`, "lock the app again.");
  const missing = about("app.lock_missing", "The app has no lock file.", file, "lock the app, and commit the file.");
  const cases: [change: () => void, problem: LockProblem][] = [
    [() => {}, mismatch],
    [() => writeFileSync(file, "<<<<<<< ours\n"), invalid],
    [() => rmSync(file), missing],
  ];
  for (const [change, problem] of cases) {
    change();
    assert.deepEqual((await loaded(app, {}, { only: ["clock"] })).lock, problem);
    // As a whole it is refused.
    assert.deepEqual(await problemsOf(app, {}), [problem]);
  }
  assert.equal(existsSync(file), false);
  assert.deepEqual(thatWrote(app, "ran"), ["clock"]);
});

test("S-010.4 an app that is loaded as a whole has neither `only` nor `lock`", async () => {
  const app = helpdeskWith();
  await lockApp(app);
  const fields = [
    "config",
    "resolution",
    "plugins",
    "contextOf",
    "core",
    "mode",
    "settingsMark",
    "folder",
    "holdsSecret",
  ];
  assert.deepEqual(Object.keys(await loaded(app, development)).sort(), fields.sort());
});
