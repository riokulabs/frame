import "../scripts/check/containers/in-container.ts";
// A check whose child never ends, or ends by itself. Here, because processes are ended by signals, and some stay behind.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

const cli = join(import.meta.dirname, "../packages/core/cli");
const program = join(cli, "test/support/checking.ts");

function write(folder: string, path: string, content: unknown): void {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), typeof content === "string" ? content : JSON.stringify(content));
}

/** An app with the plugin `csat`, which runs `code` when it is loaded. */
function appWith(code: string): string {
  const folder = mkdtempSync(join(tmpdir(), "check-"));
  write(folder, "package.json", { name: "desk", private: true, type: "module" });
  write(folder, "app.config.json", { app: "desk", plugins: ["csat"] });
  write(folder, "node_modules/csat/package.json", { name: "csat", version: "1.0.0", type: "module" });
  write(folder, "node_modules/csat/plugin.manifest.json", {
    format: 1,
    framework: "~0.0.0",
    key: "csat",
    module: "./index.js",
  });
  write(folder, "node_modules/csat/index.js", `${code}\nexport default { key: "csat" };\n`);
  const locked = spawnSync(process.execPath, [join(cli, "dist/command.js"), "resolve"], {
    cwd: folder,
    encoding: "utf8",
  });
  assert.equal(locked.status, 0, locked.stdout);
  return folder;
}

const start = (folder: string) =>
  spawn(process.execPath, [program, "check", "--json"], { cwd: folder, stdio: ["ignore", "pipe", "inherit"] });

async function check(folder: string) {
  const child = start(folder);
  const [output, [status]] = await Promise.all([text(child.stdout), once(child, "close")]);
  const { ok, problems } = JSON.parse(output);
  assert.deepEqual([status, ok], [1, false]);
  return problems as { code: string; where: string[]; message: string; fix: string }[];
}

/** The processes that run a check in a child, by their command. */
const children = () =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/u.test(name))
    .filter((id) => {
      try {
        return readFileSync(`/proc/${id}/cmdline`, "utf8").includes("check-in-child");
      } catch {
        return false;
      }
    });

const anyCode =
  "Any code in the process may have done it, such as a timer of another plugin or a condition of an access rule.";

test("RFC 26 rule 23: a plugin that never ends is named, and nothing goes on", async () => {
  const loop = 'process.on("SIGTERM", () => {}); while (true) {}';
  const problems = await check(appWith(loop));
  assert.deepEqual(problems, [
    {
      code: "plugin.load_failed",
      where: ["csat"],
      message: `There was no answer after 2 seconds. csat was loading then. ${anyCode}`,
      fix: "look for code that never ends, first in csat.",
    },
  ]);
  assert.deepEqual(children(), []);
});

test("RFC 26 rules 23 and 24: a file of the app that never ends is named after the problems of the steps before", async () => {
  const folder = appWith("");
  write(folder, "actions/add.ts", "while (true) {}");
  write(folder, "schema/note.json", { format: 1 });
  const problems = await check(folder);
  assert.deepEqual(problems.map(({ code, where }) => [code, where]).slice(-1), [
    ["app.load_failed", ["actions/add.ts"]],
  ]);
  assert.match(problems[0]?.code ?? "", /^schema\./u);
  assert.deepEqual(children(), []);
});

test("RFC 26 rule 15: a plugin that ends the process, with a good exit code too", async () => {
  for (const code of ["process.exit(0);", 'process.kill(process.pid, "SIGKILL"); while (true) {}']) {
    const [problem, ...others] = await check(appWith(code));
    assert.deepEqual([problem?.code, problem?.where, others], ["cli.internal_error", ["csat"], []]);
    assert.match(problem?.message ?? "", /^The process ended without an answer\. csat was loaded last\./u);
  }
});

test("(S) a plugin starts a program that keeps the pipe open: the command ends all the same", async () => {
  const keep =
    'import { spawn, spawnSync } from "node:child_process"; spawn("sleep", ["50"], { stdio: ["ignore", "ignore", "ignore", 3] });';
  const begin = performance.now();
  const [problem] = await check(appWith(`${keep} process.exit(0);`));
  assert.deepEqual([problem?.code, problem?.where], ["cli.internal_error", ["csat"]]);
  assert.ok(performance.now() - begin < 10_000);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`a check that is stopped with ${signal} leaves no child in its endless loop`, { timeout: 10_000 }, async () => {
    const loop = 'import { writeFileSync } from "node:fs"; writeFileSync("loading", ""); while (true) {}';
    const folder = appWith(loop);
    const child = start(folder);
    while (!existsSync(join(folder, "loading"))) {
      await wait(20);
    }
    assert.equal(children().length, 1);
    child.kill(signal);
    assert.deepEqual(await once(child, "close"), [null, signal]);
    assert.deepEqual(children(), []);
  });
}
