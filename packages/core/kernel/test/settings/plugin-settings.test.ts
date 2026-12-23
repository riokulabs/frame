import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { PluginError, type PluginManifest, type Secret } from "@unpublished/contracts";
import { manifests, manifestWith, read } from "../support/settings-app.ts";

const plain: PluginManifest = { format: 1, key: "plain", module: "./index.js" };
const plugins = new Map([...manifests, ["@kite/plain", plain]]);
const environment = { PASSWORD: "hunter2" };

/** What each plugin gets. */
async function settingsFor(config: object) {
  const { outcome } = await read({ config, environment, plugins });
  assert.ok(outcome.ok);
  return (plugin: string) => outcome.settings.get(plugin) ?? assert.fail(plugin);
}

const refusalOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof PluginError);
    return { code: error.code, message: error.message, fix: error.fix };
  }
  return undefined;
};

test("S-012.4 a plugin finds its own settings, and every name that it does not state is refused", async () => {
  const of = await settingsFor({ "mail-a": { host: "h", password: "env:PASSWORD" }, survey: { delayHours: 2 } });
  const [mail, survey] = [of("@kite/mail"), of("@kite/survey")];
  assert.deepEqual([mail.get("host"), mail.get("port"), mail.get("rate")], ["h", 587, undefined]);
  assert.equal(mail.get<Secret>("password").reveal(), "hunter2");
  assert.equal(survey.get("delayHours"), 2);
  const ofSurvey = 'These stand there now: "delayHours"';
  const none = "Nothing stands there now";
  for (const [plugin, name, shown, names] of [
    ["@kite/survey", "password", '"password"', ofSurvey],
    ["@kite/survey", "constructor", '"constructor"', ofSurvey],
    ["@kite/plain", "host", '"host"', none],
    ["@kite/plain", "a\nFix: run this", '"a\\nFix: run this"', none],
  ] as const) {
    assert.deepEqual(
      refusalOf(() => of(plugin).get(name)),
      {
        code: "plugin.undeclared_setting",
        message: `${plugin} reads the setting ${shown}, but does not say that it takes it.`,
        fix: `add ${shown}: { "type": "<type>" } to "properties" in "settings" of ${plugin}, in plugin.manifest.json, or correct the name. ${names}.`,
      },
    );
  }
});

test("S-012.4 nobody can change a value: not the plugin, and not who holds the configuration", async () => {
  const hosts = ["a", "b"];
  const ports = { type: "array", items: { type: "integer" }, default: [1] };
  const { outcome } = await read({
    config: { x: { hosts } },
    plugins: new Map([
      [
        "x",
        manifestWith("x", {
          hosts: { type: "array", items: { type: "string" } },
          ports,
        }),
      ],
    ]),
  });
  assert.ok(outcome.ok);
  const settings = outcome.settings.get("x");
  for (const name of ["hosts", "ports"]) {
    assert.throws(() => settings?.get<string[]>(name).push("c"), TypeError, name);
  }
  assert.throws(() => Object.assign(settings ?? {}, { get: () => "x" }), TypeError);
  hosts.push("c");
  ports.default.push(2);
  assert.deepEqual([settings?.get("hosts"), settings?.get("ports")], [["a", "b"], [1]]);
});

test("RFC 10 rule 36: printed and as JSON, settings show each value and no secret", async () => {
  const of = await settingsFor({ "mail-a": { host: "h", password: "env:PASSWORD" } });
  const settings = of("@kite/mail");
  assert.equal(inspect(settings), "{ host: 'h', port: 587, password: '[secret]' }");
  assert.equal(JSON.stringify({ settings }), '{"settings":{"host":"h","port":587,"password":"[secret]"}}');
  assert.equal(JSON.stringify(of("@kite/survey")), "{}");
  // As console.dir prints it, which ignores how an object wants to be printed.
  assert.doesNotMatch(inspect(settings, { customInspect: false, showHidden: true, depth: 9 }), /hunter2/);
});
