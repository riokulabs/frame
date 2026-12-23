// What `.env` in the folder of an app does (RFC 26 rules 27, 28 and 47).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Secret } from "@unpublished/contracts";
import { type LoadOptions, loadApp } from "@unpublished/kernel";
import { development, production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

interface Case {
  /** The text of `.env`. */
  file?: string;
  variables?: Record<string, string>;
  /** The text of the file of APP_SETTINGS_FILE. */
  computer?: string;
  /** The settings of the framework in app.config.json. */
  config?: object;
  options?: LoadOptions;
  /** Nobody chose a host. Only in development, the app then starts. */
  noHost?: true;
}

/** This process has these variables until the end of the test, or until the function that it gives is called. */
function setVariables(t: TestContext, variables: Record<string, string>) {
  const reset = () => {
    for (const name of Object.keys(variables)) {
      Reflect.deleteProperty(process.env, name);
    }
  };
  Object.assign(process.env, variables);
  t.after(reset);
  return reset;
}

function appWith({ file, computer, config = {}, options = {}, noHost }: Case) {
  const app = newFolder("app");
  const elsewhere = newFolder("computer");
  writeFiles(app, file === undefined ? {} : { ".env": file });
  writeFiles(elsewhere, computer === undefined ? {} : { "settings.json": computer });
  const path = join(elsewhere, "settings.json");
  writeFiles(elsewhere, { key: production.KEY_OF_THE_APP });
  const safe = { publicUrl: production.APP__CORE__PUBLIC_URL, appKey: `file:${join(elsewhere, "key")}` };
  const core = { ...safe, ...(noHost ? {} : { host: "::1" }), ...config };
  const given = { config: { app: "helpdesk", plugins: [], settings: { core } }, ...options };
  return { app, path, load: (environment?: NodeJS.ProcessEnv) => loadApp(app, environment, given) };
}

async function load(t: TestContext, one: Case) {
  const { path, load } = appWith(one);
  const ofFile = one.computer === undefined ? {} : { APP_SETTINGS_FILE: path };
  const reset = setVariables(t, { ...one.variables, ...ofFile });
  const outcome = await load();
  reset();
  return outcome;
}
/** The settings of the framework with these names. */
async function valuesOf(t: TestContext, one: Case, ...names: string[]) {
  const outcome = await load(t, one);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return names.map((name) => outcome.app.core.get(name));
}
async function problemsOf(t: TestContext, one: Case) {
  const outcome = await load(t, one);
  return outcome.ok ? [] : outcome.problems;
}

const word = "APP__CORE__ENVIRONMENT=development\n";
const inDevelopment = ["development", "127.0.0.1"]; // Only there, the app has a host that nobody chose.

test("RFC 26 rule 27: with the word and the database in .env, the app runs in development", async (t) => {
  const file = `${word}APP__CORE__DATABASE_HOST=localhost\nAPP__CORE__DATABASE_NAME=helpdesk\n`;
  assert.deepEqual(await valuesOf(t, { file, noHost: true }, "environment", "host"), inDevelopment);
  // Some editors write an invisible mark in front.
  assert.deepEqual(await valuesOf(t, { file: `\uFEFF${file}`, noHost: true }, "environment", "host"), inDevelopment);
});

test("RFC 26 rule 27: the word in .env does not speak of a database that a variable names", async (t) => {
  const variables = { APP__CORE__DATABASE_HOST: "db.internal" };
  const problems = await problemsOf(t, { file: word, variables, noHost: true });
  assert.deepEqual(
    problems.map(({ code }) => code),
    ["settings.missing"], // The host, which only development chooses by itself.
  );
});

const inPlace = {
  variables: (tls: boolean, host: boolean): Case => ({
    variables: {
      ...(tls ? { APP__CORE__DATABASE_TLS: "false" } : {}),
      ...(host ? { APP__CORE__DATABASE_HOST: "db.example.com" } : {}),
    },
  }),
  ".env": (tls: boolean, host: boolean): Case => ({
    file: `${tls ? "APP__CORE__DATABASE_TLS=false\n" : ""}${host ? "APP__CORE__DATABASE_HOST=db.example.com" : ""}`,
  }),
  "settings file": (tls: boolean, host: boolean): Case => ({
    computer: JSON.stringify({ core: settingsOf(tls, host) }),
  }),
  "app.config.json": (tls: boolean, host: boolean): Case => ({ config: settingsOf(tls, host) }),
};
const settingsOf = (tls: boolean, host: boolean) => ({
  ...(tls ? { databaseTls: false } : {}),
  ...(host ? { databaseHost: "db.example.com" } : {}),
});
const names = ["variables", ".env", "settings file", "app.config.json"] as const;
for (const [at, tls] of names.entries()) {
  test(`RFC 20: databaseTls: false from ${tls} does not count for a host from a place that wins`, async (t) => {
    const isEncrypted = async (one: Case) => (await valuesOf(t, one, "databaseTls"))[0];
    assert.equal(await isEncrypted(inPlace[tls](true, false)), false, "no host");
    assert.equal(await isEncrypted(inPlace[tls](true, true)), false, "the same place");
    for (const [index, host] of names.entries()) {
      if (index !== at) {
        assert.equal(
          await isEncrypted({ ...inPlace[tls](true, false), ...inPlace[host](false, true) }),
          index < at,
          host,
        );
      }
    }
  });
}

test("RFC 20: a host that several places name is the one that counts for databaseTls: false", async (t) => {
  const one = { ...inPlace[".env"](true, true), ...inPlace.variables(false, true) };
  assert.deepEqual(await valuesOf(t, one, "databaseTls"), [true]);
});

test("RFC 26 rule 28: first come the variables, then .env, the settings file and app.config.json", async (t) => {
  const one: Case = {
    variables: { APP__CORE__DATABASE_USER: "variable" },
    file: "APP__CORE__DATABASE_USER=file\nAPP__CORE__DATABASE_NAME=file",
    computer: '{ "core": { "databaseUser": "computer", "databaseName": "computer", "databaseHost": "computer" } }',
    config: { databaseUser: "app", databaseName: "app", databaseHost: "app", databaseMigrationUser: "app" },
  };
  assert.deepEqual(await valuesOf(t, one, "databaseUser", "databaseName", "databaseHost", "databaseMigrationUser"), [
    ...["variable", "file", "computer", "app"],
  ]);
});

test("RFC 26 rule 47: a reference gets its secret from .env, unless there is such a variable", async (t) => {
  const reveal = async (one: Case) => {
    const [secret] = (await valuesOf(t, one, "databasePassword")) as [Secret];
    return secret.reveal();
  };
  assert.equal(await reveal({ file: "TEST_TOKEN=geheim", config: { databasePassword: "env:TEST_TOKEN" } }), "geheim");
  const file = "APP__CORE__DATABASE_PASSWORD=env:TEST_TOKEN\nTEST_TOKEN=geheim";
  assert.equal(await reveal({ file }), "geheim");
  assert.equal(await reveal({ file, variables: { TEST_TOKEN: "other" } }), "other");
});

const wrong = "APP__CORE__PORT=x";

test("RFC 26 rules 18 and 47: .env is not read in production, or if nothing from outside counts", async (t) => {
  for (const one of [
    { variables: { APP__CORE__ENVIRONMENT: "production" } },
    { computer: '{ "core": { "environment": "production" } }' },
    { options: { outside: false } },
  ]) {
    assert.deepEqual(await valuesOf(t, { file: wrong, ...one }, "port"), [3000]);
  }
});

test("RFC 26 rule 47: .env is not read if the caller gives an environment, also that of the process", async () => {
  const { load } = appWith({ file: wrong });
  assert.deepEqual([(await load({})).ok, (await load(process.env)).ok, (await load()).ok], [true, true, false]);
});

test("RFC 26 rule 47: only .env in the folder of the app counts", async (t) => {
  const { app, load } = appWith({ file: "APP__CORE__PORT=4000" });
  const inside = join(app, "inside");
  mkdirSync(inside);
  const before = process.cwd();
  t.after(() => process.chdir(before));
  process.chdir(app);
  setVariables(t, development);
  const inner = await loadApp(inside, undefined, { config: { app: "helpdesk", plugins: [] } });
  process.chdir(before);
  const outer = await load();
  assert.deepEqual(
    [inner, outer].map((one) => one.ok && one.app.core.get("port")),
    [3000, 4000],
  );
});

test("RFC 26 rule 47: with a broken settings file .env is not read, because that file could say production", async (t) => {
  const problems = await problemsOf(t, { file: wrong, computer: "{" });
  assert.equal(problems.length, 1);
  assert.match(String(problems[0]?.where), /settings\.json:1:\d$/);
});

test("RFC 26 rule 47: nothing of .env gets into the environment of the program or a child", async (t) => {
  const before = { ...process.env };
  const file = `${word}NODE_OPTIONS=--no-such-option\nPATH=/nowhere\nNODE_ENV=production\nAPP_SETTINGS_FILE=/nowhere`;
  assert.deepEqual(await valuesOf(t, { file }, "environment"), ["development"]);
  assert.deepEqual({ ...process.env }, before);
  const child = execFileSync(process.execPath, ["-p", "process.env.APP__CORE__ENVIRONMENT"], { encoding: "utf8" });
  assert.equal(child, "undefined\n");
});

const secret = { config: { databasePassword: "env:TEST_TOKN" } };
const ofSecret = ["settings.secret_missing", 'app.config.json: settings["core"]["databasePassword"]'];
for (const [name, file, expected, one] of [
  ["a wrong value", "APP__CORE__PORT=geheim", ["settings.invalid_value", ".env: APP__CORE__PORT"]],
  [
    ...(["an empty value, and another place has one", "APP__CORE__HOST="] as const),
    ["settings.invalid_value", ".env: APP__CORE__HOST"],
    { config: { host: "10.0.0.7" } },
  ],
  ["a name that no setting has", "APP__CORE__PROT=geheim", ["settings.unknown", ".env: APP__CORE__PROT"]],
  [
    ...(["a secret in place of its reference", "APP__CORE__DATABASE_PASSWORD=geheim"] as const),
    ["settings.invalid_value", ".env: APP__CORE__DATABASE_PASSWORD"],
  ],
  [
    ...(["a value that is cut off", "APP__CORE__DATABASE_USER=ge#heim"] as const),
    ["settings.invalid_value", ".env: APP__CORE__DATABASE_USER"],
  ],
  ["a secret that is cut off", "TEST_TOKN=ge#heim", ofSecret, secret],
  ["an empty secret", "TEST_TOKN=", ofSecret, secret],
  ["no secret, and one with a similar name", "TEST_TOKEN=geheim", ofSecret, secret],
] as [string, string, string[], Case?][]) {
  test(`RFC 26 rule 47: ${name} in .env is a problem that says where, and never what stands there`, async (t) => {
    const problems = await problemsOf(t, { ...one, file });
    assert.deepEqual(
      problems.map(({ code, where }) => [code, ...where]),
      [expected],
    );
    assert.doesNotMatch(JSON.stringify(problems), /heim|TEST_TOKEN/);
  });
}

test("RFC 26 rule 47: a variable that is empty wins over .env too, and is a wrong value", async (t) => {
  const problems = await problemsOf(t, { file: "APP__CORE__HOST=10.0.0.7", variables: { APP__CORE__HOST: "" } });
  assert.deepEqual(
    problems.map(({ code, where }) => [code, ...where]),
    [["settings.invalid_value", "environment: APP__CORE__HOST"]],
  );
});

test("RFC 26 rule 47: a line that is refused is named by its number, and nothing is called missing", async () => {
  const file = "# mine\nAPP__CORE__DATABASE_PASSWORD: geheim=1\n";
  const { app, load } = appWith({ file, options: { required: ["databaseHost"] } });
  assert.deepEqual(await load(), {
    ok: false,
    problems: [
      {
        code: "settings.file_not_loaded",
        plugins: [],
        message: "The line begins with APP__, and has no valid name and an equals sign behind it.",
        where: [`${join(app, ".env")}:2`],
        fix: "write the name in capitals, digits and _, then =, then the value.",
      },
    ],
  });
});

function makeClosed(path: string) {
  writeFileSync(path, "");
  chmodSync(path, 0);
}
const readsAll = process.platform === "win32" || process.getuid?.() === 0 ? "This account may read every file" : false;
for (const [name, message, make, skip] of [
  ["a folder", "This is a folder.", (path: string) => mkdirSync(path)],
  ["large", "The file has more than 1 MiB.", (path: string) => writeFileSync(path, "#".repeat(1024 * 1024 + 1))],
  ["not UTF-8", "The file is not UTF-8.", (path: string) => writeFileSync(path, Uint8Array.of(0x41, 0x3d, 0xff))],
  ["closed", "The file cannot be read (EACCES).", makeClosed, readsAll],
] as [string, string, (path: string) => void, (string | false)?][]) {
  test(`RFC 26 rule 47: a .env that is ${name} is a problem, but not in production`, {
    skip: skip ?? false,
  }, async (t) => {
    const { app, load } = appWith({});
    assert.equal((await load()).ok, true); // Without the file, nothing is wrong.
    make(join(app, ".env"));
    const outcome = await load();
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map((one) => [one.code, one.message, ...one.where]), [
      ["settings.file_not_loaded", message, join(app, ".env")],
    ]);
    setVariables(t, { APP__CORE__ENVIRONMENT: "production" });
    assert.equal((await load()).ok, true);
  });
}
