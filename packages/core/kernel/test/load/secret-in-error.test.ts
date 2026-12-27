import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import type { LoadedApp } from "@unpublished/contracts";
import { loadApp, loadFiles, lockApp, startApp, uncaughtError } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const secret = "hunter2 opens it";
const twoLines = "first line\nsecond line";
const leftOut = "The text of the error is left out, because it contains a secret.";
const environment = { ...development, MAIL_PASSWORD: secret, MAIL_KEY: twoLines };
const settings = {
  type: "object",
  properties: {
    host: { type: "string" },
    password: { type: "string", secret: true },
    key: { type: "string", secret: true },
  },
};

/** An app with `mail`, which has two secrets, and `survey`, which has none and runs this code. */
async function appWith(code: string): Promise<string> {
  const app = newFolder("app");
  const given = { mail: { host: "smtp.example.com", password: "env:MAIL_PASSWORD", key: "env:MAIL_KEY" } };
  writeFiles(app, {
    "app.config.json": JSON.stringify({ app: "helpdesk", plugins: ["mail", "survey"], settings: given }),
  });
  const install = (key: string, more: object, own: string) =>
    writeFiles(join(app, "node_modules", key), {
      "package.json": '{ "type": "module", "version": "1.0.0" }',
      "plugin.manifest.json": JSON.stringify({ format: 1, framework: "~0.0.0", key, module: "./index.js", ...more }),
      "index.js": own,
    });
  install("mail", { settings }, 'export default { key: "mail" };');
  install("survey", {}, code);
  await lockApp(app);
  return app;
}
async function loaded(code: string): Promise<LoadedApp> {
  const result = await loadApp(await appWith(code), environment);
  assert.ok(result.ok, JSON.stringify(result));
  return result.app;
}

/** What is thrown, as code, and the lines that are shown of it. */
const cases: [what: string, thrown: string, lines: string[]][] = [
  ["the message", `new Error("login with ${secret} failed")`, [leftOut]],
  [
    "a cause",
    `new Error("a", { cause: new Error("${secret}", { cause: new Error("c") }) })`,
    ["survey says: a", `The cause: ${leftOut}`, "The cause: survey says: c"],
  ],
  ["a thrown text", `"${secret}"`, [leftOut]],
  ["a message of which the end would not be shown", `new Error("x".repeat(300) + "${secret}")`, [leftOut]],
  ["one that the cut would halve", `new Error("x".repeat(210) + "${secret}")`, [leftOut]],
  ["one with a line break", `new Error("the key is " + ${JSON.stringify(twoLines)})`, [leftOut]],
  ["one that the plugin cut itself", 'new Error("hunter2 opens")', ["survey says: hunter2 opens"]],
  ["a setting that is no secret", 'new Error("smtp.example.com")', ["survey says: smtp.example.com"]],
];

test("S-057.4 a text with a secret is left out while a plugin is loaded, and the others stay", async () => {
  for (const [what, thrown, lines] of cases) {
    const result = await loadApp(await appWith(`throw ${thrown};`), environment);
    assert.deepEqual(
      result.ok ? [] : result.problems.map(({ code, message }) => [code, message]),
      [["plugin.load_failed", lines.join("\n")]],
      what,
    );
  }
});

test("S-057.4 a text with a secret is left out after a failed start, and the others stay", async () => {
  for (const [what, thrown, lines] of cases) {
    const app = await loaded(`export default { key: "survey", start() { throw ${thrown}; } };`);
    assert.deepEqual(
      (await startApp(app).ended).map(({ code, message }) => [code, message]),
      [["plugin.start_failed", ["survey could not start.", ...lines].join("\n")]],
      what,
    );
    // An error that nobody caught belongs to no plugin.
    const uncaught = startApp(app);
    uncaught.fail(new Error(secret));
    assert.equal((await uncaught.ended)[0]?.message, `Nobody caught an error.\n${leftOut}`);
  }
});

test("RFC 11 rule 44: the secrets of the framework itself count too", async () => {
  const from = {
    ...{ ...environment, DB_PASSWORD: "db-hunter3", DB_CA: "-----BEGIN\nabc" },
    ...{ APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD", APP__CORE__DATABASE_CA: "env:DB_CA" },
    APP__CORE__DATABASE_HOST: "db.internal",
  };
  for (const [text, shown] of [
    ["no login with db-hunter3", leftOut],
    ["bad certificate: -----BEGIN\nabc", leftOut],
    ["db.internal is away", "survey says: db.internal is away"],
  ] as const) {
    const result = await loadApp(await appWith(`throw new Error(${JSON.stringify(text)});`), from);
    assert.deepEqual(result.ok ? [] : result.problems.map(({ message }) => message), [shown]);
  }
});

test("RFC 11 rule 44: a place with a secret is left out, also in the encoded form of an address", async () => {
  const leftOutPlace = "The place is left out, because it contains a secret.";
  const cases: [place: string, shown: string][] = [
    [`file:///app/index.js?${secret}`, leftOutPlace],
    [`file:///app/index.js?${encodeURIComponent(secret)}`, leftOutPlace],
    [`file:///app/index.js#${encodeURIComponent(twoLines)}`, leftOutPlace],
    [`file:///app/index.js?${encodeURIComponent(secret)}%`, "The place is left out, because it cannot be decoded."],
    ["file:///app/a%20b.js", "file:///app/a%20b.js:1:1"],
    ["/app/100%/index.cjs", "/app/100%/index.cjs:1:1"], // A path has no encoded form.
  ];
  for (const [place, shown] of cases) {
    const code = `const error = new Error("x");
      error.stack = "Error: x\\n    at ${place}:1:1";
      throw error;`;
    const result = await loadApp(await appWith(code), environment);
    assert.deepEqual(
      result.ok ? [] : result.problems.map(({ where }) => where),
      [["survey: ./index.js", `survey: ${shown}`]],
      place,
    );
  }
});

test("RFC 11 rule 42: a loaded app has the real path of its folder", async () => {
  const app = await appWith('export default { key: "survey" };');
  const link = join(newFolder(), "link");
  symlinkSync(app, link);
  const result = await loadApp(link, environment);
  assert.equal(result.ok && result.app.folder, app);
  // Also when the code of a plugin changes the current folder.
  const before = process.cwd();
  const moving = await appWith('process.chdir("/"); export default { key: "survey" };');
  try {
    process.chdir(dirname(moving));
    const moved = await loadApp(basename(moving), environment);
    assert.equal(moved.ok && moved.app.folder, moving);
  } finally {
    process.chdir(before);
  }
});

test("RFC 11 rule 44: it holds for an error that comes when no plugin is being loaded", async () => {
  await loaded('export default { key: "survey" };');
  assert.equal(uncaughtError(new Error(secret)).message, `Nobody caught an error.\n${leftOut}`);
});

test("RFC 11 rule 44: no text of an uncaught error is shown while the secrets of the app are not known", async () => {
  await loaded('export default { key: "survey" };');
  const wrong = await appWith('export default { key: "survey" };');
  writeFiles(wrong, {
    "app.config.json": JSON.stringify({ app: "helpdesk", plugins: ["mail"], settings: { mail: { host: 7 } } }),
  });
  assert.equal((await loadApp(wrong, environment)).ok, false);
  assert.deepEqual(uncaughtError(new Error(secret)), {
    code: "app.uncaught_error",
    message:
      "Nobody caught an error.\nThe text of the error is left out, because the secrets of the app are not known.",
    where: [],
    fix: "correct the settings to see it. Then: handle this error where it happens.",
  });
});

test("RFC 11 rule 44: with nothing from outside, no text of an error is shown, and the fix says how to see it", async () => {
  const text = "The text of the error is left out, because the secrets of the app are not read.";
  const see = "start the app to see it. Then: ";
  const nothing = { outside: false };
  const app = await appWith(`throw new Error("login with ${secret} failed", { cause: "${secret}" });`);
  assert.deepEqual(await loadApp(app, environment, nothing), {
    ok: false,
    problems: [
      {
        code: "plugin.load_failed",
        plugins: ["survey"],
        message: text,
        where: ["survey: ./index.js"],
        fix: `${see}if a package is missing, install it. Otherwise correct the code if the plugin is yours, or tell its author.`,
      },
    ],
  });
  // Also of a file of the app itself, and of an error that comes later.
  const right = await appWith('export default { key: "survey" };');
  writeFiles(right, { "actions/a.mjs": `throw new Error("${secret}");` });
  assert.equal((await loadApp(right, environment, nothing)).ok, true);
  const files = await loadFiles(right, ["actions/a.mjs"]);
  assert.deepEqual(files.ok ? [] : files.problems, [
    {
      ...{ code: "app.load_failed", plugins: [], message: text, where: ["actions/a.mjs"] },
      fix: `${see}if a package is missing, install it. Otherwise correct the file.`,
    },
  ]);
  assert.deepEqual(uncaughtError(new Error(secret)), {
    ...{ code: "app.uncaught_error", message: `Nobody caught an error.\n${text}`, where: [] },
    fix: `${see}handle this error where it happens.`,
  });
  // The next app of the same process is not touched by it.
  assert.equal((await loadApp(right, environment)).ok, true);
  assert.equal(uncaughtError(new Error("a")).message, "Nobody caught an error.\nthe error says: a");
});

test("RFC 11 rule 45: an app says whether a text holds a secret, and never shows one", async () => {
  const app = await loaded('export default { key: "survey" };');
  assert.deepEqual(
    [secret, `a ${twoLines} b`, "hunter2", "smtp.example.com", "", "[secret]"].map((text) => app.holdsSecret(text)),
    [true, true, false, false, false, false],
  );
  const printed = inspect(app, { depth: Number.POSITIVE_INFINITY, showHidden: true }) + JSON.stringify(app);
  for (const text of ["hunter2", "second line"]) {
    assert.equal(printed.includes(text), false, text);
  }
});
