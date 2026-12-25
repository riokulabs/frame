import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const marked = "hunter2 opens it";
const outside = {
  APP__MAIL__HOST: marked,
  APP__MAIL__PORT: marked,
  APP__NOBODY__A: marked,
  DB_PASSWORD: marked,
  [`APP__${marked}`]: marked,
};

/** The example with the plugin `mail`, which needs a host and a password. `code` is its code. */
async function appNeedingMail(code = 'export default { key: "mail" };', more: object = {}): Promise<string> {
  const app = await appWith({
    ...example,
    ".env": `DB_PASSWORD=${marked}`,
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:DB_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: {
        type: "object",
        properties: { host: { type: "string" }, port: { type: "integer" }, password: { type: "string", secret: true } },
        required: ["host", "password"],
      },
    },
    "node_modules/mail/index.js": code,
    ...more,
  });
  const contracts = join(import.meta.dirname, "../../../contracts");
  mkdirSync(join(app, "node_modules/@unpublished"));
  symlinkSync(contracts, join(app, "node_modules/@unpublished/contracts")); // For its access rules.
  writeFileSync(join(app, "computer.json"), JSON.stringify({ mail: { host: marked, [marked]: marked } }));
  return app;
}

/** The outcome, in which nothing of what stands outside is found, wherever it stands. */
async function checked(app: string) {
  const environment = { ...outside, APP_SETTINGS_FILE: join(app, "computer.json") };
  Object.assign(process.env, environment);
  try {
    const given = await prepareApp(app, environment, { outside: false });
    const ofProcess = await prepareApp(app, undefined, { outside: false });
    for (const outcome of [given, ofProcess]) {
      assert.ok(!inspect(outcome, { depth: Number.POSITIVE_INFINITY, showHidden: true }).includes(marked));
    }
    assert.deepEqual(ofProcess.ok, given.ok);
    return given;
  } finally {
    for (const name of Object.keys(environment)) {
      Reflect.deleteProperty(process.env, name);
    }
  }
}

test("RFC 26 rule 17: an app can be prepared with nothing from outside, and nothing of that comes back", async () => {
  const app = await appNeedingMail();
  const prepared = await checked(app);
  assert.ok(prepared.ok, JSON.stringify(prepared));
  assert.equal(prepared.value.app.contextOf("mail").settings.get("host"), undefined);

  const before = await prepareApp(await migrated(app), address);
  assert.deepEqual(before.ok ? [] : before.problems.map(({ code }) => code), [
    "settings.missing",
    "settings.secret_missing",
  ]);
});

test("RFC 26 rule 18: nothing from outside stands in the problems of any step", async () => {
  const early = await checked(
    await appNeedingMail("export default 7;", { "schema/ticket.json": "[]", "actions/reply.ts": "export {};" }),
  );
  assert.deepEqual(early.ok ? [] : early.problems.map(({ code }) => code), [
    "schema.invalid_value",
    "plugin.load_failed",
    "app.load_failed",
  ]);
  const action =
    'export const a = { kind: "action", name: "ticket.close", summary: "x", input: {}, output: {}, risk: "low", run() {} };';
  const role = `import { allow, defineRole } from "@unpublished/contracts";
    export const agent = defineRole("agent", { grants: [allow("ticket.nothing")] });`;
  for (const [file, code, expected] of [
    ["actions/close.js", action, "action.duplicate_name"],
    ["access/agent.js", role, "access.invalid_rule"],
  ] as const) {
    const late = await checked(await appNeedingMail(undefined, { "package.json": { type: "module" }, [file]: code }));
    assert.deepEqual(late.ok ? [] : late.problems.map((problem) => problem.code), [expected]);
  }
});
