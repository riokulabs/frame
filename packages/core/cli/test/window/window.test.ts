// `start` in development: the real program, with the app in a process of its own (RFC 54 rules 1 to 3, 6, 7, 10, 12, 14 and
// 43). Each app stops by itself. What needs a signal or a terminal stands in tests/window.container.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { suite, type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { lockApp } from "@unpublished/kernel";
import { freePort } from "../../../../../tests/shared/free-port.ts";
import { production } from "../support/starting.ts";

const main = fileURLToPath(new URL("../../dist/command.js", import.meta.url));
const development = { APP__CORE__ENVIRONMENT: "development" };
/** Calls the listener of the app for a stop, once it runs. */
const stops = "setTimeout(() => process.emit('SIGTERM'), 100);";

/** An app with one plugin. `start` and `stop` are the code of it. */
async function appWith(t: TestContext, { start = stops, stop = "", app = "helpdesk", before = "" }) {
  const folder = mkdtempSync(join(tmpdir(), "window-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const own = join(folder, "node_modules/survey");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(folder, "app.config.json"), JSON.stringify({ app, plugins: ["survey"] }));
  writeFileSync(join(own, "package.json"), '{ "type": "module" }');
  writeFileSync(join(own, "plugin.manifest.json"), '{ "format": 1, "key": "survey", "module": "./index.js" }');
  writeFileSync(
    join(own, "index.js"),
    `${before}\nexport default { key: "survey", async start() { ${start} }, async stop() { ${stop} } };`,
  );
  assert.ok((await lockApp(folder)).ok);
  return folder;
}

/** `processes` is how many ran, that of the program itself included. Its input stays open. */
async function started(
  folder: string,
  variables: object = development,
  options: readonly string[] = [],
  args = ["start"],
) {
  const port = String(await freePort());
  const seen = join(folder, "processes");
  writeFileSync(seen, "");
  const count = `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(seen)}, "x");`;
  const child = spawn(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(count)}`, ...options, main, ...args],
    { cwd: folder, env: { APP__CORE__PORT: port, ...variables }, timeout: 20_000 },
  );
  const [stdout, stderr, [code]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, "close")]);
  const plain = (output: string) =>
    output
      .replaceAll(port, "<port>")
      .replace(/(?<=\/\.try\/)[\w-]{43}$/mu, "<secret>")
      .replace(/(?<=, after )\d+\.\d(?= seconds$)/mu, "<time>");
  return { code, stdout: plain(stdout), stderr: plain(stderr), processes: readFileSync(seen, "utf8").length };
}
const linkShown =
  "helpdesk, without a version, framework 0.0.0, in development\nPlugin: survey, without a version\nSigning up is off: core.signUp\n" +
  "This app runs in development. It answers only this computer, and only through this link:\n  http://localhost:<port>/.try/<secret>\n";
const isRunning = "helpdesk is running at http://localhost:<port>, after <time> seconds\n";

// Each one starts a few programs, so they run side by side.
suite("the window of an app in development", { concurrency: 4 }, () => {
  test("RFC 54 rules 2, 10, 12 and 43: what the code prints passes unchanged, and a line break in the name of the app stays in its line", async (t) => {
    const start = `console.log("starting"); console.error("careful"); ${stops}`;
    const stop = 'process.stdout.write("no \\u001b[1mend"); process.stderr.write(Buffer.from([0xff, 0x00, 0x41]));';
    const folder = await appWith(t, { start, stop, app: "help\ndesk" });
    assert.deepEqual(await started(folder), {
      ...{ code: 0, processes: 2 },
      stdout: `starting\n${isRunning.replace("helpdesk", '"help\\ndesk"')}no \u001b[1mend`,
      stderr: `careful\n${linkShown.replace("helpdesk", '"help\\ndesk"')}\ufffd\u0000A`,
    });
  });

  test("RFC 54 rules 6 and 18: an app that ends with a problem gives its exit code, the problem once, and no link", async (t) => {
    const folder = await appWith(t, { start: 'throw new Error("no luck");' });
    const { code, stdout, stderr, processes } = await started(folder);
    assert.deepEqual(
      [code, stdout, processes, stderr.match(/^error .*$/gmu)],
      [1, "", 2, ["error plugin.start_failed"]],
    );
    assert.doesNotMatch(stderr, /\.try/u);
  });

  test("RFC 54 rule 3: code that reads its standard input gets the end at once", async (t) => {
    const start = `process.stdin.resume().on("end", () => { console.log("the end"); ${stops} });`;
    const { code, stdout } = await started(await appWith(t, { start }));
    assert.deepEqual([code, stdout.split("\n").sort()], [0, ["", isRunning.trimEnd(), "the end"]]);
  });

  test("(S) what code of the app writes into the pipe in another form is no event, and holds up nothing", async (t) => {
    const lines = ["no json", "[]", "null", "7", '{"event":7}', '{"event":"app.running","values":7}', ""];
    const start = `writeSync(3, ${JSON.stringify(lines.join("\n"))}); ${stops}`;
    const folder = await appWith(t, { before: 'import { writeSync } from "node:fs";', start });
    assert.deepEqual(await started(folder), { code: 0, processes: 2, stdout: isRunning, stderr: linkShown });
  });

  test("RFC 54 rule 7: a debugger that is asked for finds the app, at the port that was asked for", async (t) => {
    const start = `console.log(new URL(inspector.url()).port); ${stops}`;
    const folder = await appWith(t, { before: 'import inspector from "node:inspector";', start });
    const port = String(await freePort());
    const { code, stdout } = await started(folder, development, [`--inspect=127.0.0.1:${port}`]);
    assert.deepEqual([code, stdout], [0, `${port}\n${isRunning}`]);
  });

  test("RFC 54 rule 1: in production, and if the settings cannot be read, there is one process", async (t) => {
    // It ends by itself, because a stop on a server takes 5 seconds.
    const folder = await appWith(t, { start: 'throw new Error("no luck");' });
    const onServer = await started(folder, production);
    assert.deepEqual([onServer.code, onServer.processes], [1, 1]);
    assert.match(onServer.stdout, /^\{.*"event":"server\.listening".*\}\n$/u);
    assert.match(onServer.stderr, /^error plugin\.start_failed$/mu);
    const wrong = await started(folder, { ...development, APP__CORE__BODY_LIMIT: "much" });
    assert.deepEqual([wrong.code, wrong.stdout, wrong.processes], [1, "", 1]);
    assert.match(wrong.stderr, /^error settings\.invalid_value\n/u);
  });

  test("RFC 54 rule 14: a wrong option and a folder without an app are answered before there is a window", async (t) => {
    const folder = await appWith(t, {});
    const wrong = await started(folder, development, [], ["start", "--wrong"]);
    assert.deepEqual([wrong.code, wrong.processes, wrong.stderr], [2, 1, ""]);
    assert.match(wrong.stdout, /^error cli\.unknown_option\n/u);
    rmSync(join(folder, "app.config.json"));
    const none = await started(folder);
    assert.deepEqual([none.code, none.processes, none.stderr], [2, 1, ""]);
    assert.match(none.stdout, /^error cli\.no_app\n/u);
  });
});
