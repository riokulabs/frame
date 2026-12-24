import "../scripts/check/containers/in-container.ts";
// Runs the last step of docs/guides/first-app.md: the app that goes on until Ctrl+C. tests/guide.test.ts follows the rest.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

test("the app of the guide runs until Ctrl+C, and says what the page shows", { timeout: 30_000 }, async () => {
  const page = await readFile(join(root, "docs/guides/first-app.md"), "utf8");
  const shown = /^```sh\nnode run\.ts\n```\n\n```text\n(.*?)^```$/msu.exec(page)?.[1];
  const config = [...page.matchAll(/^`app\.config\.json`:\n\n```json\n(.*?)^```$/gmsu)].at(-1)?.[1];
  const ofComputer = /^`\.env`:\n\n```ini\n(.*?)^```$/msu.exec(page)?.[1];
  assert.ok(shown !== undefined && config !== undefined && ofComputer !== undefined);

  // As the page leaves it: in a clone, with the plugins linked by npm. The folder is gone with the container.
  const clone = await mkdtemp(join(tmpdir(), "guide-"));
  const app = join(clone, "my-app");
  await cp(join(import.meta.dirname, "fixtures/guide"), app, { recursive: true });
  await writeFile(join(app, "app.config.json"), config);
  await writeFile(join(app, ".env"), ofComputer);
  await mkdir(join(clone, "node_modules"));
  await symlink(join(root, "node_modules/@unpublished"), join(clone, "node_modules/@unpublished"));
  await mkdir(join(app, "node_modules"));
  for (const name of ["hello-short", "hello-long", "welcome"]) {
    await symlink(join(app, "plugins", name), join(app, "node_modules", name));
  }

  /** The time is another one in each run. This gives it that of the page. */
  const time = /(?<=, after )\d+\.\d(?= seconds$)/mu;
  const withTime = (text: string) => text.replace(time, time.exec(shown)?.[0] ?? assert.fail());
  const run = (file: string) => {
    const child = spawn(process.execPath, [file], { cwd: app, stdio: ["ignore", "pipe", "pipe"] });
    const said = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"] as const) {
      child[name].setEncoding("utf8").on("data", (text: string) => {
        said[name] += text;
        if (file === "run.ts" && /^my-app is running at .* seconds\n$/mu.test(said.stdout)) {
          child.kill("SIGINT"); // What Ctrl+C sends.
        }
      });
    }
    // The link comes first. Its end is another one each time, and the page shows dots there.
    const output = () => said.stderr.replace(/(?<=\/\.try\/)[\w-]{43}$/mu, "...") + withTime(said.stdout);
    return new Promise((resolve) => child.on("close", (exitCode) => resolve({ output: output(), exitCode })));
  };
  assert.deepEqual(await run("lock.ts"), { output: "The app is locked.\n", exitCode: 0 });
  assert.deepEqual(await run("run.ts"), { output: shown, exitCode: 0 });
});
