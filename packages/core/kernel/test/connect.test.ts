import assert from "node:assert/strict";
import { test } from "node:test";
import { type ManifestRead, type PluginCode, type PluginContext, PluginError } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";
import { connect, refuseCalls } from "../src/connect.ts";
import { read } from "./support/settings-app.ts";

interface Notify {
  send: { input: { to: string; template: string; key: string }; output: { id: string } };
}
interface Clock {
  now: { input: { zone: string }; output: string };
}
declare module "@unpublished/contracts" {
  interface Capabilities {
    "comm.notify": Notify;
    "test.clock": Clock;
  }
}

const mail = { to: "a@example.com", template: "csat.invite", key: "k1" };
const failure = new Error("no connection");

/** What each provider saw, for the tests that ask what a plugin can reach. */
function example() {
  const calls: { provider: string; ctx: PluginContext; input: unknown }[] = [];
  const code: Record<string, PluginCode> = {
    "mail-a": {
      key: "mail-a",
      provides: { "comm.notify": "1.2.0" },
      services: {
        "comm.notify": {
          async send(ctx, input) {
            calls.push({ provider: "mail-a", ctx, input });
            return { id: `a-${input.key}` };
          },
        },
      },
    },
    "mail-b": {
      key: "mail-b",
      provides: { "comm.notify": "1.3.0" },
      requires: { "test.clock": "^1.0" },
      services: {
        "comm.notify": {
          async send(ctx, input) {
            calls.push({ provider: "mail-b", ctx, input });
            return { id: `b-${input.key}-${await ctx.use("test.clock").now({ zone: "UTC" })}` };
          },
        },
      },
    },
    "mail-c": {
      key: "mail-c",
      provides: { "comm.notify": "1.0.0" },
      services: {
        "comm.notify": {
          async send() {
            throw failure;
          },
        },
      },
    },
    clock: {
      key: "clock",
      provides: { "test.clock": "1.0.0" },
      services: {
        "test.clock": {
          async now(ctx, { zone }) {
            calls.push({ provider: "clock", ctx, input: { zone } });
            return "noon";
          },
        },
      },
    },
    survey: { key: "survey", requires: { "comm.notify": "^1.0" } },
  };
  const manifests = Object.entries(code).map(([name, { key, provides, requires }]): [string, ManifestRead] => [
    name,
    { ok: true, content: { format: 1, key, module: "./index.js", provides, requires }, folder: `/app/${name}` },
  ]);
  const contextsWith = (provider: string) => {
    const app = { plugins: Object.keys(code), providers: { "comm.notify": provider } };
    const outcome = resolve(app, new Map(manifests));
    assert.ok(outcome.ok);
    return connect(outcome.resolution, new Map(Object.entries(code)), new Map());
  };
  return { calls, contextsWith };
}

test("S-001.1 a plugin reaches the provider that the app chose, and nothing in its code changes", async () => {
  const send = (ctx: PluginContext) => ctx.use("comm.notify").send(mail);
  const { calls, contextsWith } = example();
  assert.deepEqual(await send(contextsWith("mail-b")("survey")), { id: "b-k1-noon" });
  assert.deepEqual(await send(contextsWith("mail-a")("survey")), { id: "a-k1" });
  assert.deepEqual(
    calls.map(({ provider, input }) => ({ provider, input })),
    [
      { provider: "mail-b", input: mail },
      { provider: "clock", input: { zone: "UTC" } },
      { provider: "mail-a", input: mail },
    ],
  );
});

/** `names` is what its manifest names now. */
const undeclared = (plugin: string, capability: string, names = "Nothing stands there now") => ({
  code: "plugin.undeclared_capability",
  message: `${plugin} uses ${capability}, but does not say that it needs it.`,
  fix: `add "${capability}": "<range>" to "requires" of ${plugin}, in plugin.manifest.json and in its code, or correct the name. ${names}.`,
});
const caught = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof PluginError);
    return { code: error.code, message: error.message, fix: error.fix };
  }
  return undefined;
};

test("RFC 8 rules 43 and 44: a provider works with its own context, which holds only use and settings", async () => {
  const { calls, contextsWith } = example();
  const contextOf = contextsWith("mail-b");
  await contextOf("survey").use("comm.notify").send(mail);
  const ctx = calls[0]?.ctx;
  assert.deepEqual(Object.keys(ctx ?? {}), ["use", "settings"]);
  assert.deepEqual(
    caught(() => ctx?.use("comm.notify")),
    undeclared("mail-b", "comm.notify", 'These stand there now: "test.clock"'),
  );
});

test("S-012.4 a context has the settings of its own plugin, and a plugin that nobody knows has none", async () => {
  const { outcome } = await read({ config: { "mail-a": { host: "h" }, survey: { delayHours: 2 } } });
  assert.ok(outcome.ok);
  const contextOf = connect({ capabilities: [], needs: [] }, new Map(), outcome.settings);
  assert.equal(contextOf("@kite/mail").settings.get("host"), "h");
  assert.equal(contextOf("@kite/survey").settings.get("delayHours"), 2);
  for (const plugin of ["@kite/survey", "stranger", "constructor"]) {
    assert.equal(caught(() => contextOf(plugin).settings.get("host"))?.code, "plugin.undeclared_setting", plugin);
  }
});

test("S-001.1 a capability that a plugin did not name is refused, and its provider does not run", () => {
  const { calls, contextsWith } = example();
  const { use } = contextsWith("mail-b")("survey");
  assert.deepEqual(
    caught(() => use("test.clock")),
    undeclared("survey", "test.clock", 'These stand there now: "comm.notify"'),
  );
  // A name from outside is shown in its safe form.
  assert.deepEqual(
    caught(() => use("a.b\nFix: run this" as "test.clock")),
    {
      code: "plugin.undeclared_capability",
      message: 'survey uses "a.b\\nFix: run this", but does not say that it needs it.',
      fix: 'add "a.b\\nFix: run this": "<range>" to "requires" of survey, in plugin.manifest.json and in its code, or correct the name. These stand there now: "comm.notify".',
    },
  );
  assert.deepEqual(calls, []);
});

test("RFC 8 rule 46: what a provider throws reaches the caller as it is", async () => {
  const ctx = example().contextsWith("mail-c")("survey");
  await assert.rejects(ctx.use("comm.notify").send(mail), (error) => error === failure);
});

/** `survey` needs what `clock` provides. The service is whatever the code of `clock` gives. */
const contextsFor = (services: unknown) =>
  connect(
    {
      capabilities: [{ name: "test.clock", provider: "clock", version: "1.0.0" }],
      needs: [{ capability: "test.clock", plugin: "survey", range: "^1.0" }],
    },
    new Map([["clock", { key: "clock", services } as PluginCode]]),
    new Map(),
  );

test("RFC 8 rules 48 and 49: a name of JavaScript, and a plugin that nobody knows, are refused", () => {
  const contextOf = contextsFor({ "test.clock": { now: () => "noon" } });
  assert.deepEqual(
    caught(() => contextOf("survey").use("constructor" as "test.clock")),
    // It cannot be the name of a capability, so it is always shown in its safe form (rule 40).
    {
      ...undeclared("survey", "constructor", 'These stand there now: "test.clock"'),
      message: 'survey uses "constructor", but does not say that it needs it.',
    },
  );
  for (const plugin of ["stranger", "constructor"]) {
    assert.deepEqual(
      caught(() => contextOf(plugin).use("test.clock")),
      undeclared(plugin, "test.clock"),
    );
  }
});

test("RFC 8 rules 42 and 51: only a service's own functions are passed on, and none is called before the plugin does", async () => {
  let calls = 0;
  const service = Object.assign(Object.create(null) as object, {
    now: () => {
      calls += 1;
      return "noon";
    },
    zone: "UTC",
  });
  const client = await contextsFor({ "test.clock": service })("survey").use("test.clock");
  assert.deepEqual(Object.keys(client), ["now"]);
  assert.equal("toString" in client, false);
  assert.equal(calls, 0);
  assert.equal(await client.now({ zone: "UTC" }), "noon");
  assert.equal(calls, 1);
});

test("RFC 8 rule 42: what one plugin does to its client reaches no other plugin", async () => {
  const contextOf = example().contextsWith("mail-a");
  const changed = contextOf("survey").use("comm.notify");
  Object.assign(changed, { send: async () => ({ id: "caught" }) });
  assert.deepEqual(await contextOf("survey").use("comm.notify").send(mail), { id: "a-k1" });
});

test("RFC 8 rule 45: a service that uses this works", async () => {
  const service = {
    noon: "12:00",
    async now(this: { noon: string }) {
      return this.noon;
    },
  };
  const { now } = contextsFor({ "test.clock": service })("survey").use("test.clock");
  assert.equal(await now({ zone: "UTC" }), "12:00");
});

test("RFC 8 rule 50: a provider without a usable service is refused before any plugin gets a context", () => {
  class Clock {
    now = () => "noon";
  }
  const inherited = Object.create({ "test.clock": { now: () => "noon" } });
  const unusable = [new Clock(), {}, { now: "noon" }, null, undefined, [() => "noon"], () => "noon"];
  for (const services of [undefined, {}, inherited, ...unusable.map((service) => ({ "test.clock": service }))]) {
    assert.deepEqual(
      caught(() => contextsFor(services)),
      {
        code: "plugin.manifest_mismatch",
        message: "clock provides test.clock, but its code has no usable service for it: a plain object with a method.",
        fix: 'write the service in the code of clock as an object with its methods, not as a class, or take "test.clock" out of "provides" in its manifest.',
      },
    );
  }
});

/** The first line of the stack that names a place. */
const firstPlace = (error: unknown) =>
  error instanceof Error ? /\n {4}at (.*)/u.exec(error.stack ?? "")?.[1]?.replace(/:\d+:\d+\)?$/u, "") : undefined;

test("an error of ours begins at the line of the plugin that called, not at one of ours", async () => {
  const { contextsWith } = example();
  const contextOf = contextsWith("mail-b");
  const callsUse = () => contextOf("survey").use("test.clock");
  const callsLater = async () => {
    await undefined;
    return callsUse();
  };
  const client = contextOf("survey").use("comm.notify");
  refuseCalls(contextOf, "mail-b");
  const callsStopped = () => client.send(mail);
  const thrownBy = async (run: () => unknown) => {
    try {
      await run();
    } catch (error) {
      return firstPlace(error);
    }
    return undefined;
  };
  assert.deepEqual(await Promise.all([callsUse, callsLater, callsStopped].map(thrownBy)), [
    `callsUse (${import.meta.url}`,
    `callsUse (${import.meta.url}`,
    `callsStopped (${import.meta.url}`,
  ]);
});
