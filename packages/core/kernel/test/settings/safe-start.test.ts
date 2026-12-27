// What an app in production needs before it starts (RFC 31 rules 4 to 9, RFC 47 rule 3).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type LoadOptions, loadApp } from "@unpublished/kernel";
import { readSettings } from "../../src/settings/settings.ts";
import { development, production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

type Environment = Record<string, string | undefined>;
const app = newFolder("app");
const config = { app: "helpdesk", plugins: [] };

async function problemsWith(environment: Environment, options: LoadOptions = {}) {
  const outcome = await loadApp(app, environment, { config, ...options });
  return outcome.ok ? [] : outcome.problems;
}
const codesWith = async (...given: Parameters<typeof problemsWith>) =>
  (await problemsWith(...given)).map(({ code, where }) => [code, ...where]);

const withKey = (key: string | undefined) => ({ ...production, KEY_OF_THE_APP: key });
const withAddress = (address: string | undefined) => ({ ...production, APP__CORE__PUBLIC_URL: address });
const unsafeKey = ["security.unsafe_start", "core: appKey"];
const unsafeAddress = ["security.unsafe_start", "core: publicUrl"];
const noHost = ["settings.missing", 'app.config.json: settings["core"]["host"]'];

test("RFC 31 rule 5: a safe app in production has no problem, whichever word says so", async () => {
  for (const word of [undefined, "test", "production"]) {
    assert.deepEqual(await problemsWith({ ...production, APP__CORE__ENVIRONMENT: word }), []);
  }
});

test("RFC 31 rule 6: a key with fewer than 32 bytes is refused, and bytes are not characters", async () => {
  for (const key of ["k".repeat(32), `${"k".repeat(30)}ü`, "🔑".repeat(8)]) {
    assert.deepEqual(await problemsWith(withKey(key)), [], key);
  }
  for (const key of ["k".repeat(31), `${"k".repeat(29)}ü`, "🔑".repeat(7), "k"]) {
    assert.deepEqual(await codesWith(withKey(key)), [unsafeKey], key);
  }
});

test("RFC 31 rule 6: a key from an example is refused wherever the word stands in it, and only once if it is short", async () => {
  const long = "k".repeat(40);
  for (const key of [
    `example-${long}`,
    `${long}example-${long}`,
    `"example-${long}"`,
    `${long}example-`,
    "example-k",
  ]) {
    assert.deepEqual(await codesWith(withKey(key)), [unsafeKey], key);
  }
  const [short] = await problemsWith(withKey("example-k"));
  assert.match(short?.message ?? "", /is too short/);
});

test("RFC 31 rule 6: without a key the app does not start, also with one of spaces", async () => {
  const { APP__CORE__APP_KEY: _, ...withoutKey } = production;
  assert.deepEqual(await codesWith(withoutKey), [unsafeKey]);
  assert.deepEqual(await codesWith(withKey(" ".repeat(40))), [unsafeKey]);
  // A reference that leads nowhere is one problem, and not two.
  for (const key of [undefined, ""]) {
    assert.deepEqual(await codesWith(withKey(key)), [["settings.secret_missing", "environment: APP__CORE__APP_KEY"]]);
  }
});

test("RFC 31 rule 7: the address for people is there and begins with https://", async () => {
  for (const address of [
    "https://desk.example.com",
    "https://desk.example.com:8443",
    "https://10.0.0.7",
    "https://[::1]:1",
  ]) {
    assert.deepEqual(await problemsWith(withAddress(address)), [], address);
  }
  assert.deepEqual(await codesWith(withAddress(undefined)), [unsafeAddress]);
  assert.deepEqual(await codesWith(withAddress("http://desk.example.com")), [unsafeAddress]);
});

test("RFC 31 rule 7: an address of another form is a wrong value, in development too", async () => {
  const wrong = [
    ...["https://ana@desk.example.com", "https://ana:geheim@desk.example.com", "https://desk.example.com/app"],
    ...["https://desk.example.com/", "https://desk.example.com?a=1", "https://desk.example.com#a", "https://"],
    ...["https://desk.example.com:0", "https://desk.example.com:65536", "https://desk.example.com:", "https://[desk]"],
    ...["https://a:b:c", "https://desk.example.com\n", " https://desk.example.com", "https://desk.example.com\\@evil"],
    ...[
      "data:text/plain,a",
      "file:///srv/app",
      "ftp://desk.example.com",
      "desk.example.com",
      "HTTPS://desk.example.com",
    ],
    ...["", "   "],
  ];
  for (const address of wrong) {
    for (const environment of [production, development]) {
      assert.deepEqual(
        await codesWith({ ...environment, APP__CORE__PUBLIC_URL: address }),
        [["settings.invalid_value", "environment: APP__CORE__PUBLIC_URL"]],
        JSON.stringify(address),
      );
    }
  }
  assert.deepEqual(await problemsWith({ ...development, APP__CORE__PUBLIC_URL: "http://localhost:3000" }), []);
});

test("RFC 47 rule 3: in production, nobody chooses a host for the operator", async () => {
  assert.deepEqual(await codesWith({ ...production, APP__CORE__HOST: undefined }), [noHost]);
  for (const host of ["", "   "]) {
    assert.deepEqual(await codesWith({ ...production, APP__CORE__HOST: host }), [
      ["settings.invalid_value", "environment: APP__CORE__HOST"],
    ]);
  }
});

test("RFC 31 rule 5: all that is wrong comes in one run, before any code of a plugin was loaded", async () => {
  const folder = newFolder("app-with-plugin");
  const settings = { type: "object", properties: { seats: { type: "integer" } } };
  writeFiles(join(folder, "node_modules/survey"), {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": JSON.stringify({
      format: 1,
      framework: "~0.0.0",
      key: "survey",
      module: "./index.js",
      settings,
    }),
    "index.js":
      'import { writeFileSync } from "node:fs"; writeFileSync(import.meta.dirname + "/ran", ""); export default { key: "survey" };',
  });
  const load = (environment: Environment) =>
    loadApp(folder, environment, { config: { app: "helpdesk", plugins: ["survey"] } });
  const refused = await load({ APP__SURVEY__SEATS: "many" });
  const found = refused.ok ? [] : refused.problems.map(({ code, where }) => [code, ...where]);
  assert.deepEqual(found, [
    ["settings.invalid_value", "environment: APP__SURVEY__SEATS"],
    noHost,
    unsafeKey,
    unsafeAddress,
  ]);
  const ran = join(folder, "node_modules/survey/ran");
  assert.equal(existsSync(ran), false);
  assert.equal((await load(production)).ok, true);
  assert.equal(existsSync(ran), true); // So the file does show that it ran.
});

test("RFC 31 rule 4: each problem names the setting that keeps an app with the word out of development", async () => {
  const problems = await problemsWith(
    { ...development, APP__CORE__HOST: "::1" },
    {
      config: { ...config, settings: { core: { databaseName: "helpdesk" } } },
    },
  );
  const because =
    'This app runs in production, because core.databaseName comes from another place than the word "development".';
  assert.deepEqual(
    problems.map(({ message }) => message),
    [`${because} core.appKey has no value.`, `${because} core.publicUrl has no value.`],
  );
});

test("RFC 31 rule 5: an app without a word is told which one makes it an app in development", async () => {
  const problems = await problemsWith({ APP__CORE__HOST: "::1" });
  assert.equal(problems.length, 2);
  for (const { message, fix } of problems) {
    assert.match(message, /^This app runs in production\. core\./);
    assert.match(fix, /APP__CORE__ENVIRONMENT=development/);
  }
  const [onServer] = await problemsWith({ APP__CORE__HOST: "::1", APP__CORE__ENVIRONMENT: "production" });
  assert.doesNotMatch(onServer?.fix ?? "", /development/);
});

test("RFC 31 rule 5: nothing is asked of an app in development or of a check", async () => {
  assert.deepEqual(await problemsWith(development), []);
  assert.deepEqual(await problemsWith({ ...development, APP__CORE__APP_KEY: "env:K", K: "short" }), []);
  assert.deepEqual(await problemsWith({}, { outside: false }), []);
  assert.deepEqual(await problemsWith({}, { only: [] }), []);
});

test("RFC 31 rule 9: no value stands in a problem, and no length", async () => {
  const environment = { ...withKey("geheim-geheim"), APP__CORE__PUBLIC_URL: "http://geheim.example.com" };
  const problems = await problemsWith(environment);
  assert.equal(problems.length, 2);
  assert.doesNotMatch(JSON.stringify(problems), /geheim|\b13\b/);
});

test("(S) in production, a file that was written for development lets no strangers in", async () => {
  const [word, open] = ["APP__CORE__ENVIRONMENT=development\n", "APP__CORE__SIGN_UP=true\n"];
  const role = "APP__CORE__SIGN_UP_ROLE=customer\n";
  const [signUp, signUpRole] = [["core: signUp"], ["core: signUpRole"]];
  const both = [...signUp, ...signUpRole];
  const onServer = { ...production, APP__CORE__DATABASE_HOST: "db.internal", APP__CORE__DATABASE_NAME: "desk" };
  const place = newFolder("server");
  const problemsOf = async (envText: string, more: Environment, forMigrations = false) => {
    writeFiles(place, { ".env": envText });
    const core = { isForCheck: false, forMigrations };
    const read = await readSettings({ core, envFile: join(place, ".env") }, new Map(), { ...onServer, ...more });
    return read.ok ? [] : read.problems;
  };
  const table: readonly (readonly [envText: string, more: Environment, expected: readonly string[]])[] = [
    [word + open + role, {}, both],
    [word + open, {}, signUp],
    [word + role, { APP__CORE__SIGN_UP: "true" }, signUpRole],
    // Another word from outside does not make it another file.
    [word + open + role, { APP__CORE__ENVIRONMENT: "test" }, both],
    // Whoever wants it says so outside, and whoever does not is not asked.
    [word + open + role, { APP__CORE__SIGN_UP: "true", APP__CORE__SIGN_UP_ROLE: "customer" }, []],
    [word + open, { APP__CORE__SIGN_UP: "false" }, []],
    // Many keep their real settings in this file, on a server of their own.
    [open + role, {}, []],
    [`APP__CORE__ENVIRONMENT=production\n${open}${role}`, {}, []],
    // All of it comes from the file, as on the computer of the developer.
    [word + open + role, { APP__CORE__DATABASE_HOST: undefined, APP__CORE__DATABASE_NAME: undefined }, []],
  ];
  for (const [envText, more, expected] of table) {
    const problems = await problemsOf(envText, more);
    const says = JSON.stringify([envText, more]);
    assert.deepEqual(
      problems.flatMap(({ where }) => where),
      expected,
      says,
    );
    assert.ok(
      problems.every(({ code, message }) => code === "security.unsafe_start" && message.includes('".env"')),
      says,
    );
    assert.doesNotMatch(JSON.stringify(problems), /customer/u);
  }
  writeFiles(place, {
    "settings.json": JSON.stringify({ core: { environment: "development", signUp: true, signUpRole: "customer" } }),
  });
  const ofFile = await problemsOf("", { APP_SETTINGS_FILE: join(place, "settings.json") });
  assert.deepEqual(
    ofFile.flatMap(({ where }) => where),
    both,
  );
  // Another file opens it, and that one does not say "development".
  writeFiles(place, { "open.json": JSON.stringify({ core: { signUp: true, signUpRole: "customer" } }) });
  assert.deepEqual(await problemsOf(word, { APP_SETTINGS_FILE: join(place, "open.json") }), []);
  // The tables can be made all the same, or nobody could set the server up.
  assert.deepEqual(await problemsOf(word + open + role, {}, true), []);
});
