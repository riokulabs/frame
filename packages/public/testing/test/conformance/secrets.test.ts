// Which texts a report hides (RFC 33 rule 47).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { secretsOf } from "../../src/conformance/secrets.ts";

const temporary = mkdtempSync(join(tmpdir(), "secrets-"));
after(() => rmSync(temporary, { recursive: true, force: true }));

/** The folder of an app with this configuration, as text or as data. */
function appWith(settings: unknown): string {
  const folder = mkdtempSync(join(temporary, "app-"));
  const text = typeof settings === "string" ? settings : JSON.stringify({ app: "a", plugins: [], settings }, null, 2);
  writeFileSync(join(folder, "app.config.json"), text);
  return folder;
}
function fileWith(name: string, text: string): string {
  const path = join(temporary, name);
  writeFileSync(path, text);
  return path;
}

test("(S) each secret to which the configuration or a variable points is known, from a variable and from a file", () => {
  const file = fileWith("mail.txt", "from a file\n");
  const app = appWith({ core: { appKey: "env:KEY" }, mail: { password: `file:${file}`, other: "env:NOBODY_HAS_IT" } });
  const variables = {
    KEY: "the key",
    APP__MAIL__TOKEN: "env:TOKEN",
    TOKEN: "the token",
    OTHER: "env:KEY2",
    KEY2: "no",
    OTEL_EXPORTER_OTLP_METRICS_HEADERS: "api-key=tool",
  };
  assert.deepEqual([...secretsOf(app, variables)].sort(), ["from a file", "the key", "the token", "tool"]);
});

test("(S) the file of APP_SETTINGS_FILE is read too, also with a byte order mark", () => {
  const settings = JSON.stringify({ mail: { password: "env:MAIL" } });
  for (const [name, text] of [
    ["plain.json", settings],
    ["marked.json", `\ufeff${settings}`],
  ] as const) {
    const variables = { APP_SETTINGS_FILE: fileWith(name, text), MAIL: "the mail" };
    assert.deepEqual(secretsOf(appWith({}), variables), ["the mail"], name);
  }
});

test("(S) a byte order mark and the last line break are no part of a secret, as for the app itself", () => {
  const app = appWith({ mail: { password: `file:${fileWith("mark.txt", "\ufeffthe secret\r\n")}` } });
  assert.deepEqual(secretsOf(app, {}), ["the secret"]);
});

test("(S) a reference counts by its value, however the file writes it", () => {
  const app = appWith(String.raw`{ "app": "a", "settings": { "mail": { "password": "\u0065nv:MAIL" } } }`);
  assert.deepEqual(secretsOf(app, { MAIL: "the mail" }), ["the mail"]);
});

test("without a configuration, or with one that cannot be read, there are only those of the variables", () => {
  const variables = { APP__A__B: "env:ONE", ONE: "1", APP__A__C: "text" };
  assert.deepEqual(secretsOf(join(temporary, "none"), variables), ["1"]);
  assert.deepEqual(secretsOf(appWith("{ no JSON"), variables), ["1"]);
});
