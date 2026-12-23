import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { loadApp, lockApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";
import { noPipes } from "../support/settings-app.ts";
import { testClock } from "../support/test-clock.ts";

const inTime = { timeout: 30_000 };
const onlyWithPipes = { ...inTime, skip: noPipes };
const ofMail = { type: "object", properties: { password: { type: "string", secret: true } } };

/** An app with one plugin, and a pipe to which nobody ever writes. */
async function appWith({ code = 'export default { key: "mail-a" };' }) {
  const app = newFolder("app");
  const pipe = join(app, "pipe");
  writeFiles(app, {
    "app.config.json": JSON.stringify({ app: "helpdesk", plugins: ["mail-a"] }),
    "node_modules/mail-a/package.json": '{ "type": "module" }',
    "node_modules/mail-a/plugin.manifest.json": JSON.stringify({
      ...{ format: 1, key: "mail-a", module: "./index.js", settings: ofMail },
    }),
    "node_modules/mail-a/index.js": code,
  });
  await lockApp(app);
  return { app, pipe };
}
const problemsOf = async (loaded: ReturnType<typeof loadApp>) => {
  const outcome = await loaded;
  return outcome.ok ? [] : outcome.problems;
};
const notLoaded = {
  code: "plugin.load_failed",
  plugins: ["mail-a"],
  message: "The code was not loaded within 10000 milliseconds.",
  where: ["mail-a: ./index.js"],
  fix: "the plugin's author has to move work and waiting out of the code that runs on loading.",
};

test("S-011.3 the code of a plugin has 10 seconds to load", inTime, async (t) => {
  const { app } = await appWith({ code: "await new Promise(() => {});" });
  const clock = testClock(t);
  const loaded = loadApp(app, development);
  await clock.timerIsSet;
  await clock.endsAfter(loaded, 10_000);
  assert.deepEqual(await problemsOf(loaded), [notLoaded]);
});

test("S-011.3 code that never pauses has 10 seconds to load as well", inTime, async (t) => {
  const clock = testClock(t);
  t.after(() => Reflect.deleteProperty(globalThis, "compute"));
  Object.assign(globalThis, { compute: clock.compute });
  for (const [computed, problems] of [
    [10_000, []],
    [10_001, [notLoaded]],
  ] as const) {
    const { app } = await appWith({ code: `compute(${computed}); export default { key: "mail-a" };` });
    assert.deepEqual(await problemsOf(loadApp(app, development)), problems, `${computed} milliseconds`);
  }
});

test("S-012.3 reading a secret or the settings file has 10 seconds", onlyWithPipes, async (t) => {
  const { app, pipe } = await appWith({});
  execFileSync("mkfifo", [pipe]);
  const noSecret = {
    code: "settings.secret_missing",
    plugins: ["mail-a"],
    message: 'mail-a does not get its secret "password": the file was not read in time.',
    where: ["environment: APP__MAIL_A__PASSWORD"],
    fix: `find out why nothing comes from file:${pipe}.`,
  };
  const noFile = {
    code: "settings.file_not_loaded",
    plugins: [],
    message: "The file was not read within 10 seconds.",
    where: [pipe],
    fix: "name another file, or take the variable APP_SETTINGS_FILE away.",
  };
  for (const [name, value, problem] of [
    ["APP__MAIL_A__PASSWORD", `file:${pipe}`, noSecret],
    ["APP_SETTINGS_FILE", pipe, noFile],
  ] as const) {
    await t.test(name, async (t) => {
      const clock = testClock(t);
      const loaded = loadApp(app, { ...development, [name]: value });
      await clock.timerIsSet;
      await clock.endsAfter(loaded, 10_000);
      assert.deepEqual(await problemsOf(loaded), [problem]);
    });
  }
});
