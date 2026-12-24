// Which texts a report hides (RFC 33 rule 47).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { secretsOf } from "../../src/conformance/secrets.ts";

const folder = mkdtempSync(join(tmpdir(), "secrets-"));
after(() => rmSync(folder, { recursive: true, force: true }));

test("(S) each secret to which the configuration or a variable points is known, from a variable and from a file", () => {
  const file = join(folder, "mail.txt");
  writeFileSync(file, "from a file\n");
  const settings = { core: { appKey: "env:KEY" }, mail: { password: `file:${file}`, other: "env:NOBODY_HAS_IT" } };
  writeFileSync(join(folder, "app.config.json"), JSON.stringify({ app: "a", plugins: [], settings }, null, 2));
  const variables = {
    KEY: "the key",
    APP__MAIL__TOKEN: "env:TOKEN",
    TOKEN: "the token",
    OTHER: "env:KEY2",
    KEY2: "no",
  };
  assert.deepEqual([...secretsOf(folder, variables)].sort(), ["from a file", "the key", "the token"]);
});

test("without a configuration there are only those of the variables", () => {
  assert.deepEqual(secretsOf(join(folder, "none"), { APP__A__B: "env:ONE", ONE: "1", APP__A__C: "text" }), ["1"]);
});
