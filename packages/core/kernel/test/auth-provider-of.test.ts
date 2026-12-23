// How the framework, and nobody else, reaches the plugin that signs people in (RFC 45 rules 2, 3 and 32).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { AccountStore, AppConfig, LoadedApp, PasswordCall } from "@unpublished/contracts";
import { authProviderOf, loadApp, lockApp } from "@unpublished/kernel";
import { development } from "./support/environments.ts";
import { newFolder, writeFiles } from "./support/plugin-folders.ts";

const provides = { "core.auth": "1.0.0" };
/** It gives back all that it was given, so that a test sees it. */
const service = (key: string) => `{ "core.auth": {
  signUp: async (ctx, call) => { globalThis.seen.push(["${key}", "signUp", ctx.settings.get("realm"), call]); return "made"; },
  signIn: async (ctx, call) => { globalThis.seen.push(["${key}", "signIn", ctx.settings.get("realm"), call]); },
} }`;
const seen: unknown[][] = [];
Object.assign(globalThis, { seen });

async function load(plugins: Record<string, { manifest?: object; code?: string }>, changes: Partial<AppConfig>) {
  const app = newFolder("app");
  const config = { app: "helpdesk", plugins: Object.keys(plugins), ...changes };
  writeFiles(app, { "app.config.json": JSON.stringify(config) });
  for (const [key, { manifest = {}, code = "" }] of Object.entries(plugins)) {
    writeFiles(join(app, "node_modules", key), {
      "package.json": '{ "type": "module", "version": "1.0.0" }',
      "plugin.manifest.json": JSON.stringify({ format: 1, key, module: "./index.js", ...manifest }),
      "index.js": `export default { key: "${key}", ${code} };`,
    });
  }
  await lockApp(app);
  return loadApp(app, development);
}
const auth = (key: string) => ({
  manifest: { provides, settings: { type: "object", properties: { realm: { type: "string", default: key } } } },
  code: `provides: ${JSON.stringify(provides)}, services: ${service(key)}`,
});
async function loaded(...given: Parameters<typeof load>): Promise<LoadedApp> {
  const outcome = await load(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.app;
}

const store: AccountStore = {
  userByAddress: async () => undefined,
  makeUser: async () => "ana",
  setPassword: async () => {},
  makeSignIn: async () => {},
};
const call: PasswordCall = { store, address: "ana@example.com", password: "correct horse battery" };

test("RFC 45 rule 32: only the chosen plugin is called, with its own context and the whole input", async () => {
  const app = await loaded(
    { "auth-a": auth("auth-a"), "auth-b": auth("auth-b") },
    { providers: { "core.auth": "auth-b" } },
  );
  const check = authProviderOf(app);
  assert.ok(check);
  assert.deepEqual([await check.signUp(call), await check.signIn(call)], ["made", undefined]);
  assert.deepEqual(
    seen.map((one) => one.slice(0, 3)),
    [
      ["auth-b", "signUp", "auth-b"],
      ["auth-b", "signIn", "auth-b"],
    ],
  );
  for (const [, , , given] of seen) {
    assert.equal(given, call); // The very same, so the store works too.
  }
});

test("RFC 45 rule 2: an app where nobody signs people in starts, and has no provider", async () => {
  assert.equal(authProviderOf(await loaded({ survey: {} }, {})), undefined);
});

test("RFC 45 rule 2: an app does not start with a plugin for it that nobody chose", async () => {
  const outcome = await load({ "auth-a": auth("auth-a") }, {});
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ code }) => code), ["plugin.not_chosen"]);
});

test("RFC 45 rule 3: a plugin that asks for it is refused, and is not told to declare it", async () => {
  const app = await loaded({ "auth-a": auth("auth-a"), survey: {} }, { providers: { "core.auth": "auth-a" } });
  for (const plugin of ["survey", "auth-a"]) {
    // The compiler refuses the name already.
    assert.throws(() => app.contextOf(plugin).use("core.auth" as never), {
      code: "plugin.undeclared_capability",
      message: `${plugin} uses core.auth, and only the framework may call that.`,
      fix: "let people sign in through the addresses of the framework.",
    });
  }
});
