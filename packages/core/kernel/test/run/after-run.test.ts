import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { LoadedApp, RunProblem } from "@unpublished/contracts";
import { startApp } from "@unpublished/kernel";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";
import { appOf, placeUnknown, textLeftOut } from "../support/running-apps.ts";

const word = "ana@example.com";

/** An error without a place. */
function errorOf(message: string, fields: object = {}, cause?: unknown): Error {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.stack = `Error: ${message}`;
  return Object.assign(error, fields);
}
/** An error below as many others. */
const below = (depth: number, error: Error): Error => (depth === 0 ? error : errorOf("x", {}, below(depth - 1, error)));

const uncaught = (lines: string[], where: string[]): RunProblem => ({
  code: "app.uncaught_error",
  message: ["Nobody caught an error.", ...lines].join("\n"),
  where,
  fix: "handle this error where it happens.",
});
const notStopped = (lines: string[], where: string[]): RunProblem => ({
  code: "plugin.stop_failed",
  plugin: "survey",
  message: ["survey could not stop.", ...lines].join("\n"),
  where: where.map((place) => `survey: ${place}`),
  fix: "correct what survey says.",
});

/** What is reported of an error that nobody catches while the app runs, and of the same one in a `stop`. */
async function reportsOf(thrown: unknown, more?: Partial<LoadedApp>): Promise<RunProblem[]> {
  const stop = () => {
    throw thrown;
  };
  const run = startApp(appOf({ survey: { stop } }, more));
  assert.equal(await run.running, true);
  run.fail(thrown);
  return run.ended;
}

test("S-057.4 once the app ran, a report has nothing that an error says", async () => {
  const cases: [what: string, thrown: unknown, places: number][] = [
    ["the message", errorOf(word), 1],
    ["the name", errorOf("x", { name: word }), 1],
    ["the code", errorOf("x", { code: word }), 1],
    ["another field", errorOf("x", { detail: word }), 1],
    ["a cause", below(1, errorOf(word, { name: word, code: word })), 2],
    ["the third cause", below(3, errorOf(word)), 4],
    ["the fourth cause", below(4, errorOf(word, { code: "plugin.not_running" })), 4],
    ["a cause that is no error", errorOf("x", {}, word), 1],
    ["a thrown text", word, 1],
    ["a thrown object", { message: word, code: "plugin.not_running" }, 1],
  ];
  for (const [what, thrown, places] of cases) {
    const where = Array(places).fill(placeUnknown);
    assert.deepEqual(await reportsOf(thrown), [uncaught([textLeftOut], where), notStopped([textLeftOut], where)], what);
  }
});

test("S-057.4 a code of the framework stays, and no other", async () => {
  const known = errorOf(word, { code: "plugin.not_running" });
  const code = "Its code is plugin.not_running.";
  const ofCause = "The code of a cause is plugin.not_running.";
  const pretends = { toString: () => "plugin.not_running" };
  const throws = Object.defineProperty(errorOf("x"), "code", {
    get() {
      throw new Error(word);
    },
  });
  const cases: [what: string, thrown: unknown, lines: string[], places: number][] = [
    ["its own", known, [code], 1],
    ["that of the third cause", below(3, known), [ofCause], 4],
    ["both", errorOf("x", { code: "input.invalid" }, known), ["Its code is input.invalid.", ofCause], 2],
    ["one of Node.js", errorOf("x", { code: "ECONNREFUSED" }), [], 1],
    ["a name of JavaScript", errorOf("x", { code: "constructor" }), [], 1],
    ["an object that looks like one", errorOf("x", { code: pretends }), [], 1],
    ["one that throws", throws, [], 1],
  ];
  for (const [what, thrown, lines, places] of cases) {
    const where = Array(places).fill(placeUnknown);
    const texts = [textLeftOut, ...lines];
    assert.deepEqual(await reportsOf(thrown), [uncaught(texts, where), notStopped(texts, where)], what);
  }
});

test("S-057.4 an app that never ran shows the message, and no other field", async () => {
  const more = "This error holds more, which is left out here.";
  const thrown = errorOf("no template", { detail: word });
  const start = () => {
    throw thrown;
  };
  const failed = startApp(appOf({ mail: { stop: start }, survey: { start } }));
  const stopped = startApp(appOf({ survey: { stop: start } }));
  stopped.stop();
  const texts = (problems: RunProblem[]) => problems.map(({ message }) => message);
  assert.deepEqual(texts(await failed.ended), [
    `survey could not start.\nsurvey says: no template\n${more}`,
    `mail could not stop.\nmail says: no template\n${more}`,
  ]);
  assert.deepEqual(texts(await stopped.ended), [`survey could not stop.\nsurvey says: no template\n${more}`]);
});

/** An app with a plugin in it, one behind a link, and a file that belongs to neither. Each file has two lines. */
function folders() {
  const root = newFolder();
  const code = "one();\nthrow x;"; // The last line has 8 columns.
  writeFiles(root, {
    "app/index.js": code,
    "app/with space/ü.js": code,
    "app/node_modules/survey/index.js": code,
    "linked/index.js": code,
    "outside/index.js": code,
    "app-2/index.js": code,
  });
  symlinkSync(join(root, "linked"), join(root, "app/node_modules/linked"));
  symlinkSync(join(root, "outside/index.js"), join(root, "app/leads-out.js"));
  mkdirSync(join(root, "app/folder.js"));
  const app = join(root, "app");
  const plugins = ["survey", "linked"].map((name) => ({
    ...{ name, key: name, folder: join(app, "node_modules", name), code: { key: name } },
  }));
  return { root, app, plugins };
}

test("S-057.4 a place is shown only if it was found in the app or a plugin", async () => {
  const { root, app, plugins } = folders();
  const url = (path: string) => pathToFileURL(join(root, path)).href;
  const own = url("app/index.js");
  const cases: [place: string, shown: string][] = [
    [`${own}:1:1`, `${app}/index.js:1:1`],
    [`${own}:2:8`, `${app}/index.js:2:8`],
    [`${app}/index.js:2:8`, `${app}/index.js:2:8`],
    [`${url("app/with space/ü.js")}:2:1`, `${app}/with space/"\\u00fc.js":2:1`],
    [`${url("app/node_modules/survey/index.js")}:1:4`, `${app}/node_modules/survey/index.js:1:4`],
    [`${url("linked/index.js")}:2:1`, `${root}/linked/index.js:2:1`],
    [`${own}?${word}:1:1`, `${app}/index.js:1:1`],
    [`${own}#${word}:1:1`, `${app}/index.js:1:1`],
    [`${own}:2:9`, placeUnknown],
    [`${own}:3:1`, placeUnknown],
    [`${own}:0:1`, placeUnknown],
    [`${own}:1:0`, placeUnknown],
    [`${url("outside/index.js")}:1:1`, placeUnknown],
    [`${url("app-2/index.js")}:1:1`, placeUnknown],
    [`${url("app/leads-out.js")}:1:1`, placeUnknown],
    [`${url(`app/${word}.js`)}:1:1`, placeUnknown],
    [`${url("app/folder.js")}:1:1`, placeUnknown],
    [`${app}/index.js?${word}:1:1`, placeUnknown],
    [`https://${word}/index.js:1:1`, placeUnknown],
    [`index.js:1:1`, placeUnknown],
  ];
  for (const [place, shown] of cases) {
    const error = new Error("x");
    error.stack = `Error: x\n    at f (${place})`;
    const run = startApp(appOf({}, { folder: app, plugins }));
    await run.running;
    run.fail(error);
    assert.deepEqual(await run.ended, [uncaught([textLeftOut], [shown])], place);
  }
});

test("RFC 11 rule 42: the real folder of an app behind a link counts", async () => {
  const { root, app } = folders();
  symlinkSync(app, join(root, "link"));
  const error = new Error("x");
  error.stack = `Error: x\n    at ${pathToFileURL(join(app, "index.js")).href}:1:1`;
  const [first] = await reportsOf(error, { folder: join(root, "link") });
  assert.deepEqual(first?.where, [`${app}/index.js:1:1`]);
});

test("RFC 11 rule 44: a place that contains a secret is left out after the app ran too", async () => {
  const { app } = folders();
  const error = new Error("x");
  error.stack = `Error: x\n    at ${pathToFileURL(join(app, "index.js")).href}:1:1`;
  const [first] = await reportsOf(error, { folder: app, holdsSecret: (text) => text.includes("index") });
  assert.deepEqual(first?.where, ["The place is left out, because it contains a secret."]);
});
