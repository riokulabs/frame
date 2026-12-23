// Where the app listens (RFC 31 rules 1 and 11). In production, nobody is told an address that was not chosen.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type LoadOptions, loadApp } from "@unpublished/kernel";
import { development, production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

type Environment = Record<string, string>;
const { APP__CORE__HOST: _, ...server } = production; // On which nobody chose a host.
const app = newFolder("app");

function load(core: object, environment: Environment = {}, options: LoadOptions = {}) {
  return loadApp(
    app,
    { ...server, ...environment },
    { config: { app: "helpdesk", plugins: [], settings: { core } }, ...options },
  );
}
/** The environment of a computer whose file has these settings. */
function computerWith(core: object): Environment {
  const file = join(newFolder("computer"), "settings.json");
  writeFiles(join(file, ".."), { "settings.json": JSON.stringify({ core }) });
  return { APP_SETTINGS_FILE: file };
}
async function listensAt(...given: Parameters<typeof load>) {
  const outcome = await load(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return [outcome.app.core.get("host"), outcome.app.core.get("port")];
}
async function codesOf(...given: Parameters<typeof load>) {
  const outcome = await load(...given);
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]);
}
const invalid = (where: string) => [["settings.invalid_value", where]];
const missing = [["settings.missing", 'app.config.json: settings["core"]["host"]']];
const unsafe = ["security.unsafe_start", "core: host"];

test("RFC 31 rule 11: in development, the app listens on this computer at port 3000", async () => {
  assert.deepEqual(await listensAt({}, development), ["127.0.0.1", 3000]);
  assert.deepEqual(await listensAt({}, computerWith({ environment: "development" })), ["127.0.0.1", 3000]);
});

test("RFC 31 rule 11: nobody chose a host in production, so the app does not start", async () => {
  const elsewhere = { ...computerWith({ databaseHost: "db.internal" }), ...development };
  for (const environment of [
    {},
    { APP__CORE__ENVIRONMENT: "test" },
    { APP__CORE__ENVIRONMENT: "production" },
    // The word does not speak of a database that is named in another place (RFC 26 rule 27).
    elsewhere,
  ]) {
    assert.deepEqual(await codesOf({}, environment), missing);
  }
  assert.deepEqual(await codesOf({ databaseName: "helpdesk" }, development), missing);
  assert.deepEqual(await listensAt({}, development, { outside: false }), [undefined, 3000]);
});

test("RFC 31 rule 11: both come from each place", async () => {
  const chosen = { host: "10.0.0.7", port: 8080 };
  const expected = ["10.0.0.7", 8080];
  assert.deepEqual(await listensAt(chosen), expected);
  assert.deepEqual(await listensAt({}, computerWith(chosen)), expected);
  assert.deepEqual(await listensAt({}, { APP__CORE__HOST: "10.0.0.7", APP__CORE__PORT: "8080" }), expected);
});

test("RFC 31 rule 11: in development, only the three names of this computer are taken", async () => {
  for (const host of ["127.0.0.1", "::1", "localhost"]) {
    assert.deepEqual(await listensAt({ host }, development), [host, 3000]);
  }
  const variable = (host: string) => ({ ...development, APP__CORE__HOST: host });
  for (const host of ["0.0.0.0", "::", "192.168.1.20", "127.0.0.2", "app.example.com", "localhost.example.com"]) {
    assert.deepEqual(await codesOf({ host }, development), [unsafe], host);
    assert.deepEqual(await codesOf({}, variable(host)), [unsafe], host);
    assert.deepEqual(await listensAt({ host }), [host, 3000]); // In production it is allowed.
  }
});

test("RFC 31 rules 5 and 9: it comes with the other problems, and names no value", async () => {
  const outcome = await load({ host: "0.0.0.0", port: 0 }, development);
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      ...{ code: "settings.invalid_value", plugins: [], message: '"port" of core does not fit.' },
      ...{ where: ['app.config.json: settings["core"]["port"]'], fix: "write a whole number from 1 to 65535." },
    },
    {
      ...{ code: "security.unsafe_start", plugins: [], where: ["core: host"] },
      message: "This app runs in development, and core.host would let other computers reach it.",
      fix: 'write "127.0.0.1", "::1" or "localhost", or take it out.',
    },
  ]);
});

test("RFC 31 rule 11: a port that is none is refused", async () => {
  const inConfig = 'app.config.json: settings["core"]["port"]';
  for (const port of [0, 65_536, -1, 80.5, "3000", "http"]) {
    assert.deepEqual(await codesOf({ port }, production), invalid(inConfig), `${port}`);
  }
  for (const port of ["0", "65536", "http", "0x50", " 80", ""]) {
    assert.deepEqual(
      await codesOf({}, { ...production, APP__CORE__PORT: port }),
      invalid("environment: APP__CORE__PORT"),
      port,
    );
  }
  for (const port of [1, 65_535]) {
    assert.deepEqual(await listensAt({ port }, production), ["127.0.0.1", port]);
  }
});

test("RFC 31 rule 11: a host that is none is refused, and nothing is cut off it", async () => {
  const wrong = [
    ...["localhost:3000", "127.0.0.1:3000", "abc:3000", "[::1]", "[::1]:3000", "http://localhost", "localhost/"],
    ...[" localhost", "localhost ", "local host", "localhost\n", "", "*", ".", "a..b", "-a.com", "a_b", "Localhost"],
    ...["127.0.0.256", "127.1", "3000", "env:HOST", "a".repeat(64), Array(5).fill("a".repeat(60)).join(".")],
  ];
  for (const host of wrong) {
    // In development too it is one problem, and not two.
    for (const environment of [{}, development]) {
      assert.deepEqual(
        await codesOf({ host }, environment),
        invalid('app.config.json: settings["core"]["host"]'),
        JSON.stringify(host),
      );
    }
  }
  for (const host of ["fe80::1", "::ffff:10.0.0.1", "app", "app-1.internal"]) {
    assert.deepEqual(await listensAt({ host }), [host, 3000]);
  }
});

test("RFC 20 rule 27: no plugin gets the two", async () => {
  const folder = newFolder("app-with-plugin");
  writeFiles(join(folder, "node_modules/survey"), {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": JSON.stringify({
      ...{ format: 1, key: "survey", module: "./index.js" },
      settings: { type: "object", properties: { host: { type: "string" } } },
    }),
    "index.js": 'export default { key: "survey" };',
  });
  const outcome = await loadApp(folder, development, { config: { app: "helpdesk", plugins: ["survey"] } });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { settings } = outcome.app.contextOf("survey");
  assert.equal(settings.get("host"), undefined); // Its own, which nobody set.
  assert.throws(() => settings.get("port"), { code: "plugin.undeclared_setting" });
});
