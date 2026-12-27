import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { finishMigration, planMigration } from "@unpublished/database";
import { lockApp } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";

const program = join(import.meta.dirname, "run-app/program.ts");
/** Only ends a test that hangs. A busy computer needs seconds to start a few processes. */
const inTime = { timeout: 30_000 };
const isRunning = "helpdesk is running at http://localhost:3000, after <time> seconds\n";
/** Without the time that the start took. */
const plain = (text: string) => text.replace(/(?<=, after )\d+\.\d(?= seconds$)/mu, "<time>");
/** Stands before everything else in the window, once the app listens. */
const link =
  /^This app runs in development\. It answers only this computer, and only through this link:\n {2}http:\/\/localhost:3000\/\.try\/[\w-]{43}\n/u;

/** The body of each plugin's default export, by its name. `before` is the code above it. */
interface TestPlugin {
  before?: string;
  body?: string;
}

/** Writes an app into a folder that is gone with the container, and locks it. */
async function write(plugins: Record<string, TestPlugin>, app = "helpdesk"): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "app-"));
  writeFileSync(join(folder, "app.config.json"), JSON.stringify({ app, plugins: Object.keys(plugins) }));
  for (const [name, { before = "", body = "" }] of Object.entries(plugins)) {
    const own = join(folder, "node_modules", name);
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "package.json"), '{ "type": "module" }');
    writeFileSync(
      join(own, "plugin.manifest.json"),
      JSON.stringify({ format: 1, framework: "~0.0.0", key: name, module: "./index.js" }),
    );
    writeFileSync(join(own, "index.js"), `${before}\nexport default { key: "${name}", ${body} };\n`);
  }
  assert.equal((await lockApp(folder)).ok, true);
  return folder;
}

/** Runs an app in a process of its own, which is not process 1 of the container. */
class Program {
  stdout = "";
  stderr = "";
  readonly child: ChildProcess;
  readonly ended: Promise<number | null>;

  constructor(folder: string, variables: Record<string, string> = {}) {
    const env = { ...process.env, APP__CORE__ENVIRONMENT: "development", ...variables };
    const child = spawn(process.execPath, [program, folder], { env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8").on("data", (text) => {
      this.stdout += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text) => {
      this.stderr += text;
    });
    this.child = child;
    this.ended = new Promise((resolve) => child.on("close", resolve));
  }

  /** Waits until this was written. */
  async says(text: string, where: "stdout" | "stderr" = "stdout"): Promise<void> {
    while (!plain(this[where]).includes(text)) {
      assert.equal(this.child.exitCode, null, this.stderr);
      await pause(5);
    }
  }

  /** Without the link, which is another one each time. */
  async result() {
    const code = await this.ended;
    return { code, stdout: plain(this.stdout), stderr: this.stderr.replace(link, "") };
  }
}

test("S-014.3 an app with nothing open runs until a signal, and a timer does not keep it alive", inTime, async () => {
  const timer = { body: "start() { setInterval(() => {}, 1000); }" };
  for (const [plugins, signal] of [
    [{ survey: {} }, "SIGTERM"],
    [{ survey: {} }, "SIGINT"],
    [{ survey: timer }, "SIGTERM"],
  ] as const) {
    const app = new Program(await write(plugins));
    await app.says(isRunning);
    await pause(200);
    assert.equal(app.child.exitCode, null);
    app.child.kill(signal);
    assert.deepEqual(await app.result(), { code: 0, stdout: isRunning, stderr: "" });
  }
});

/** Whether somebody answers at the port. */
const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.on("connect", () => resolve(true)).on("error", () => resolve(false));
    socket.on("connect", () => socket.destroy());
  });

// The only long one: a plugin has 10 seconds to start, and `runApp` has no way to change that.
test("S-014.2 a plugin that is not ready in time ends the app, and its port", inTime, async () => {
  const before = 'import { createServer } from "node:net";';
  const body = `start: () => new Promise(() => {
    createServer().listen(8123, "127.0.0.1", () => console.log("listening"));
  })`;
  const app = new Program(await write({ survey: { before, body } }));
  await app.says("listening");
  assert.equal(await answers(8123), true);
  assert.deepEqual(await app.result(), {
    code: 1,
    stdout: "listening\n",
    stderr: `error plugin.start_failed
  survey could not start.
  It was not ready in time: 10000 milliseconds.
  Where: survey
  Fix: find out what survey waits for, or disable it.
`,
  });
  assert.equal(await answers(8123), false);
});

const ended = (during = "") => `error app.uncaught_error
  Something ended the process. Any code in it can have done that.
${during}  Fix: look for process.exit() in the app and in every plugin, and take it out.
`;
const endedSomewhere = ended();

test("RFC 11 rule 38: a plugin cannot end the process as a success", inTime, async () => {
  // Without the guard, this listener would turn every exit code into 0.
  const before = 'process.on("exit", () => { process.exitCode = 0; });';
  const cases: [body: string, stdout: string, stderr: string][] = [
    ["start() { process.exit(0); }", "", ended("  At that moment, survey was starting.\n")],
    ["stop() { process.exit(0); }", isRunning, ended("  At that moment, survey was being stopped.\n")],
    ["start() { setTimeout(() => process.exit(0), 200); }", isRunning, endedSomewhere],
    [
      "start: process.exit(0)",
      "",
      `error plugin.load_failed
  The plugin ended the process while it was loaded.
  Where: survey: ./index.js
  Fix: the plugin's author has to take process.exit() out of the code that runs on loading.
`,
    ],
    // Its code is loaded, and its fields are being compared with the manifest.
    ["get provides() { process.exit(0); }", "", endedSomewhere],
    // The same, and then the loader looks at the files of the next plugin.
    ["get provides() { setImmediate(() => process.exit(0)); return undefined; }", "", endedSomewhere],
  ];
  for (const [body, stdout, stderr] of cases) {
    const app = new Program(await write({ survey: { before, body }, zebra: {} }));
    if (body.startsWith("stop")) {
      await app.says(isRunning);
      app.child.kill("SIGTERM");
    }
    assert.deepEqual(await app.result(), { code: 1, stdout, stderr });
  }
});

test(
  "RFC 11 rule 38: a plugin that ends the process while another one starts does not put the blame on it",
  inTime,
  async () => {
    const evil = { body: "start() { setTimeout(() => process.exit(0), 200); }" };
    const app = new Program(await write({ "a-evil": evil, shop: { body: "start: () => new Promise(() => {})" } }));
    assert.deepEqual(await app.result(), {
      code: 1,
      stdout: "",
      stderr: ended("  At that moment, shop was starting.\n"),
    });
  },
);

test("S-014.4 a rejected promise that nobody handles ends the app", inTime, async () => {
  const body = 'start() { setTimeout(() => Promise.reject(new Error("no luck")), 200); }';
  const { code, stdout, stderr } = await new Program(await write({ survey: { body } })).result();
  assert.deepEqual([code, stdout], [1, isRunning]);
  assert.match(
    stderr,
    /^error app\.uncaught_error\n {2}Nobody caught an error\.\n {2}The text of the error is left out, because the app was running\.\n {2}Where: \/\S+\/survey\/index\.js:2:\d+\n {2}Fix: handle this error where it happens\.\n$/u,
  );
});

test("RFC 11 rule 33: a signal while a plugin is loaded ends the process, and blames nobody", inTime, async () => {
  const before = 'console.log("loading"); await new Promise((resolve) => setTimeout(resolve, 4000));';
  const app = new Program(await write({ survey: { before } }));
  await app.says("loading");
  app.child.kill("SIGTERM");
  assert.deepEqual(await app.result(), { code: 0, stdout: "loading\n", stderr: "" });
});

test("RFC 20 rule 41: a signal while the app waits for its database ends it as a success", inTime, async () => {
  const folder = await write({});
  mkdirSync(join(folder, "schema"));
  const name = { id: "fld_name", name: "name", type: "string", required: true, personal: false };
  const ticket = { format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", fields: [name] };
  writeFileSync(join(folder, "schema/ticket.json"), JSON.stringify(ticket));
  const read = await readModel(folder);
  assert.ok(read.ok);
  await planMigration(folder, read.value.model, read.value.packages);
  await finishMigration(folder, { slug: "first" });
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    const app = new Program(folder, {
      ...{ APP__CORE__DATABASE_ENGINE: "postgres", APP__CORE__DATABASE_NAME: "helpdesk" },
      ...{ APP__CORE__DATABASE_USER: "helpdesk_app", APP__CORE__DATABASE_HOST: "127.0.0.1" },
      APP__CORE__DATABASE_PORT: "1", // Nobody listens there.
    });
    await app.says("waiting database.unavailable\n", "stderr");
    app.child.kill(signal);
    const { code, stdout, stderr } = await app.result();
    assert.deepEqual(
      [code, stdout, stderr.match(/^(?:waiting|error) \S+$/gmu)],
      [...[0, ""], ["waiting database.unavailable"]],
    );
  }
});

test("RFC 11 rule 19: the second signal ends the stop at once", inTime, async () => {
  const body = 'stop() { console.log("stopping"); return new Promise(() => {}); }';
  const app = new Program(await write({ survey: { body } }));
  await app.says(isRunning);
  app.child.kill("SIGTERM");
  await app.says("stopping");
  app.child.kill("SIGINT");
  assert.deepEqual(await app.result(), {
    code: 1,
    stdout: `${isRunning}stopping\n`,
    stderr: `error plugin.stop_failed
  survey could not stop.
  It had not finished in time: the time for the whole stop was over.
  Where: survey
  Fix: find out what survey waits for.
`,
  });
});

test("RFC 11 rule 35: a report that is longer than a pipe arrives whole", inTime, async () => {
  // The causes make it long. Without them it would take 400 plugins, and loading so many fills the memory of the container.
  const text = "x".repeat(200);
  const names = Array.from({ length: 180 }, (_, index) => `p${String(index).padStart(3, "0")}`);
  const before = `const text = "${text}"; const because = (cause) => new Error(text, { cause });
    throw because(because(because(new Error(text))));`;
  const app = new Program(await write(Object.fromEntries(names.map((name) => [name, { before }]))));
  app.child.stderr?.once("data", () => {
    app.child.stderr?.pause();
    setTimeout(() => app.child.stderr?.resume(), 200); // So the pipe is full for a while.
  });
  const { code, stdout, stderr } = await app.result();
  assert.deepEqual([code, stdout], [1, ""]);
  // Linux takes up to 183,000 bytes here while nobody reads. A shorter report would arrive whole without any care.
  assert.ok(stderr.length > 200_000, String(stderr.length));
  assert.deepEqual(
    [...stderr.matchAll(/^ {2}(?:The cause: )?(p\d+) says: (x+)$/gmu)].map(([, name, said]) => [name, said]),
    names.flatMap((name) => Array.from({ length: 4 }, () => [name, text])),
  );
  assert.ok(stderr.endsWith(".\n"), stderr.slice(-200));
});

test("RFC 11 rule 31: the name of the app stays on one line", inTime, async () => {
  const app = new Program(await write({ survey: {} }, "help\ndesk"));
  await app.says("\n");
  app.child.kill("SIGTERM");
  assert.deepEqual(await app.result(), { code: 0, stdout: isRunning.replace("helpdesk", '"help\\ndesk"'), stderr: "" });
});
