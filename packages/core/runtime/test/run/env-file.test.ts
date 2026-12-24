// An app whose folder has all that it needs in `.env` (RFC 26 rule 47).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lockApp } from "@unpublished/kernel";

const script = 'import { runApp } from "@unpublished/runtime"; await runApp(process.argv[1]);';

test("RFC 26 rule 47: an app runs with what its .env says, and no variable is set", async (t) => {
  const app = mkdtempSync(join(tmpdir(), "env-file-"));
  t.after(() => rmSync(app, { recursive: true }));
  const files = {
    "app.config.json": '{ "app": "helpdesk", "plugins": ["mail"] }',
    ".env": "APP__CORE__ENVIRONMENT=development\nAPP__MAIL__HOST=from-the-file\n",
    "node_modules/mail/package.json": '{ "type": "module" }',
    "node_modules/mail/plugin.manifest.json": JSON.stringify({
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { host: { type: "string" } }, required: ["host"] },
    }),
    // Its error ends the app, because a signal is only for tests in a container.
    "node_modules/mail/index.js": `export default { key: "mail", start({ settings }) {
      process.stdout.write("mail has " + settings.get("host") + "\\n");
      setTimeout(() => { throw new Error("enough"); }, 20);
    } };`,
  };
  mkdirSync(join(app, "node_modules/mail"), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    writeFileSync(join(app, path), text);
  }
  await lockApp(app);
  const { stdout } = spawnSync(process.execPath, ["--input-type=module", "--eval", script, app], {
    ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000, env: {} },
  });
  assert.match(
    stdout,
    /^mail has from-the-file\nhelpdesk is running at http:\/\/localhost:\d+, after \d+\.\d seconds\n$/u,
  );
});
