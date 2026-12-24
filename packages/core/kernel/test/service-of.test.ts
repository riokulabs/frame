import assert from "node:assert/strict";
import { test } from "node:test";
import { type LoadedApp, type PluginCode, PluginError } from "@unpublished/contracts";
import { connect, serviceOf } from "@unpublished/kernel";
import { noSettings } from "../src/settings/settings.ts";

declare module "@unpublished/contracts" {
  interface Capabilities {
    "outside.clock": { now: { input: { zone: string }; output: string } };
  }
}

const resolution = {
  capabilities: [{ name: "outside.clock", provider: "clock", version: "1.0.0" }],
  needs: [{ capability: "outside.clock", plugin: "survey", range: "^1.0" }],
};
const caught = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof PluginError);
    return { code: error.code, message: error.message, fix: error.fix };
  }
  return undefined;
};

const clock = { key: "clock", services: { "outside.clock": { now: async () => "noon" } } } satisfies PluginCode;

/** What a plugin or a check has of an app, for the capability that `clock` provides. */
const appWith = (contextOf: LoadedApp["contextOf"]): LoadedApp => ({
  config: { app: "helpdesk", plugins: [] },
  resolution: { capabilities: [], needs: [] },
  plugins: [],
  contextOf,
  core: noSettings("core"),
  mode: { mode: "development" },
  settingsMark: "",
  folder: "/app",
  holdsSecret: () => false,
});

test("RFC 12 rule 21: a client of a provider that was not loaded refuses each call, and nothing before it", async () => {
  const contextOf = connect(resolution, new Map(), new Map());
  // An await of the client is no call.
  for (const client of [
    await contextOf("survey").use("outside.clock"),
    await serviceOf(appWith(contextOf), "outside.clock"),
  ]) {
    await assert.rejects(client.now({ zone: "UTC" }), { code: "plugin.not_running" });
    // Nobody knows what methods it has.
    const { other = async () => {} } = client as unknown as Record<string, () => Promise<void>>;
    await assert.rejects(other(), { code: "plugin.not_running" });
  }
  assert.equal(caught(() => contextOf("clock").use("outside.clock"))?.code, "plugin.undeclared_capability");
});

test("RFC 12: what no plugin provides has no service, and none has it that `connect` did not connect", () => {
  const app = appWith(connect(resolution, new Map([["clock", clock]]), new Map()));
  const notProvided = (name: string) => ({
    code: "plugin.undeclared_capability",
    message: `No plugin of the app provides ${name}.`,
    fix: "enable a plugin that provides it.",
  });
  assert.deepEqual(
    caught(() => serviceOf(app, "outside.notify" as "outside.clock")),
    notProvided("outside.notify"),
  );
  assert.deepEqual(
    caught(() => serviceOf(app, "a.b\nFix: x" as "outside.clock")),
    notProvided('"a.b\\nFix: x"'),
  );
  assert.deepEqual(
    caught(() => serviceOf(appWith(app.contextOf.bind(undefined)), "outside.clock")),
    notProvided("outside.clock"),
  );
});
