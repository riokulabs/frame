// The settings of the framework without those of the plugins (RFC 26 rules 27 and 28).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { readCore } from "../../src/settings/settings.ts";
import { fileWith, folder } from "../support/settings-app.ts";

const envFile = join(folder, "no-such-file");

test("RFC 26 rule 28: what is wrong with the settings of a plugin does not matter, wherever it stands", async () => {
  const settings = { core: { databaseName: "desk" }, mail: "no object" };
  const file = fileWith('{ "core": { "databasePort": 6000 }, "mail": 1 }');
  const variables = { APP__MAIL__PORT: "x", APP__CORE_MAIL__PORT: "x", APP_SETTINGS_FILE: file };
  const read = await readCore({ settings, required: ["databaseName"], envFile }, variables);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(
    ["databaseName", "databasePort"].map((name) => read.core.get(name)),
    ["desk", 6000],
  );
});

test("RFC 26 rule 28: a secret has no value, and what is wrong with the framework's own settings is told", async () => {
  const variables = { APP__CORE__DATABASE_PASSWORD: "env:TOKEN", TOKEN: "geheim" };
  const read = await readCore({ envFile }, variables);
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(read.core.get("databasePassword"), undefined);
  const refused = await readCore({ settings: { core: { databasePort: 0, port2: 1 } }, envFile }, {});
  assert.deepEqual(refused.ok || refused.problems.map(({ code, plugins, where }) => [code, plugins, ...where]), [
    ["settings.invalid_value", [], 'app.config.json: settings["core"]["databasePort"]'],
    ["settings.unknown", [], 'app.config.json: settings["core"]["port2"]'],
  ]);
});

test("RFC 20: databaseTls: false of a weaker place does not count for the host of a stronger one", async () => {
  const settings = { core: { databaseTls: false, databaseHost: "localhost" } };
  const tls = async (variables: Record<string, string>) => {
    const read = await readCore({ settings, envFile }, variables);
    return read.ok && read.core.get("databaseTls");
  };
  assert.deepEqual([await tls({}), await tls({ APP__CORE__DATABASE_HOST: "db.internal" })], [false, true]);
});
