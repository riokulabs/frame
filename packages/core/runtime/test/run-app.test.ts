import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { lockApp } from "@unpublished/kernel";

const script = 'import { runApp } from "@unpublished/runtime"; await runApp(process.argv[1]);';

function appWith(t: TestContext, plugins: Readonly<Record<string, string | undefined>>): string {
  const app = mkdtempSync(join(tmpdir(), "run-app-"));
  t.after(() => rmSync(app, { recursive: true }));
  writeFileSync(join(app, "app.config.json"), JSON.stringify({ app: "helpdesk", plugins: Object.keys(plugins) }));
  for (const [key, code] of Object.entries(plugins)) {
    if (code !== undefined) {
      const folder = join(app, "node_modules", key);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(folder, "plugin.manifest.json"),
        JSON.stringify({ format: 1, framework: "~0.0.0", key, module: "./index.js" }),
      );
      writeFileSync(join(folder, "index.js"), code);
    }
  }
  return app;
}

const run = (app: string, environment = "development") =>
  spawnSync(process.execPath, ["--input-type=module", "--eval", script, app], {
    env: { ...process.env, APP__CORE__ENVIRONMENT: environment },
    ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000 }, // From here, the name of the package is found.
  });

// The other tests of `runApp` send signals, so they run in a container.
test("RFC 11 rule 35: an app that cannot be loaded ends the process with its problems", (t) => {
  const app = appWith(t, { survey: undefined });
  const { status, stdout, stderr } = run(app);
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /^error \w+\.\w+\n {2}[^\n]*survey[\s\S]*\n {2}Fix: [^\n]+\n$/u);
  // In production, whoever reads only the log hears of it too.
  const { event, error } = JSON.parse(run(app, "production").stdout);
  assert.deepEqual([event, error.code], ["run.problem", "plugin.not_installed"]);
});

for (const [name, failure] of [
  ["an error", 'throw new Error("lost?");'],
  ["a rejection", 'Promise.reject(new Error("lost?"));'],
]) {
  test(`RFC 11 rule 33: ${name} between two plugins ends the process, also if a plugin listens itself`, async (t) => {
    // The getter is read after the plugin was loaded, and before the next one.
    const app = appWith(t, {
      a: `process.on("unhandledRejection", () => {}).on("uncaughtException", () => {});
        export default { key: "a", get provides() { setImmediate(() => { ${failure} }); return undefined; } };`,
      b: 'export default { key: "b" };',
    });
    await lockApp(app);
    const { status, stdout, stderr } = run(app);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.match(stderr, /^error app\.uncaught_error\n[\s\S]* says: lost\?\n/u);
  });
}
