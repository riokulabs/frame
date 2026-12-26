// An app that is opened inside a program. These apps have no database. create-app.db-test.ts has those with one, and
// tests/create-app.container.ts sends signals.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { AppError, type AppErrorCode, createApp } from "@unpublished/runtime";
import { heard, pluginApp, program, talking } from "../support/opened-app.ts";

beforeEach(() => {
  heard.length = 0;
});

const isAppError = (code: AppErrorCode) => (error: unknown) => {
  assert.ok(error instanceof AppError, String(error));
  assert.equal(error.code, code);
  return true;
};
const statusOf = (port: number) => fetch(`http://localhost:${port}/.ready`).then(({ status }) => status);

/** What a program can see of its process. */
const seen = `const seen = () => ({
    listeners: Object.fromEntries(process.eventNames().map((name) => [String(name), process.listenerCount(name)])),
    variables: { ...process.env }, folder: process.cwd(), exitCode: process.exitCode ?? "none",
  });
  process.on("SIGTERM", () => {}).on("exit", () => {}).on("uncaughtException", () => {});`;

test("the process of the program is as before, nothing is written, and nothing keeps it alive after close", async () => {
  const { folder } = await pluginApp({ plugins: { survey: talking("survey") } });
  const code = `${seen}
    report(seen());
    const app = await createApp({ folder });
    report(seen());
    await app.close();
    report(seen());`;
  const { status, stdout, stderr, reports, endedAfter } = await program(code, folder);
  assert.deepEqual([status, stdout, stderr, reports.length], [0, "", "", 3]);
  // The one exception, for promises that a request forgot. It stays, because code of a request can still go on.
  const before = reports[0] as { listeners: object };
  const listeners = { ...before.listeners, unhandledRejection: 1, rejectionHandled: 1 };
  assert.deepEqual(reports[1], { ...before, listeners });
  assert.deepEqual(reports[2], reports[1]);
  assert.ok(endedAfter < 5_000, `${endedAfter} milliseconds`);
});

test("listen adds a handler for each signal and shows the link, and close takes the handlers away", async () => {
  const { folder, port } = await pluginApp({ plugins: { survey: talking("survey") } });
  const code = `${seen}
    const app = await createApp({ folder });
    report(seen());
    await app.listen();
    report([process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")]);
    await app.close();
    report(seen());`;
  const { status, stdout, stderr, reports, endedAfter } = await program(code, folder);
  assert.deepEqual([status, stdout, reports[1]], [0, "", [2, 1]]);
  assert.deepEqual(reports[2], reports[0]);
  assert.match(
    stderr,
    new RegExp(`^This app runs in development\\..*\\n {2}http://localhost:${port}/\\.try/[\\w-]{43}\\n$`, "u"),
  );
  assert.ok(endedAfter < 5_000, `${endedAfter} milliseconds`);
});

test("starts the plugins, answers once it listens, and stops the plugins once, however often it is closed", async () => {
  const { folder, port } = await pluginApp({ plugins: { first: talking("first"), second: talking("second") } });
  const app = await createApp({ folder });
  assert.deepEqual(heard, ["first starts", "second starts"]);
  await assert.rejects(statusOf(port));
  await app.listen();
  assert.equal(await statusOf(port), 200);
  await Promise.all([app.close(), app.close()]);
  await app.close();
  assert.deepEqual(heard, ["first starts", "second starts", "second stops", "first stops"]);
  await assert.rejects(statusOf(port));
});

test("fetch and the listener answer in a server of the program, show the link once, handle no signal, and give 503 after close", async () => {
  const { folder, port } = await pluginApp({ plugins: { survey: talking("survey") } });
  const code = `${seen}
    const app = await createApp({ folder });
    const { fetch, listener } = app; // A program may hand on each of them alone.
    const { createServer } = await import("node:http");
    const server = createServer(listener);
    await new Promise((go) => server.listen(0, "127.0.0.1", go));
    const inServer = async () => (await globalThis.fetch(\`http://localhost:\${server.address().port}/.ready\`)).status;
    const ask = async () => (await fetch(new Request("http://localhost:${port}/.ready"), { address: "127.0.0.1" })).status;
    const before = seen();
    report([await ask(), await inServer()]);
    const after = seen();
    await app.close();
    report([before, after]);
    report([await ask(), await inServer()]);
    server.closeAllConnections();
    server.close();`;
  const { status, stdout, stderr, reports, endedAfter } = await program(code, folder);
  assert.deepEqual([status, stdout, reports[0], reports[2]], [0, "", [200, 200], [503, 503]]);
  const [before, after] = reports[1] as unknown[];
  assert.deepEqual(after, before);
  assert.equal(stderr.split(`http://localhost:${port}/.try/`).length, 2);
  assert.ok(endedAfter < 5_000, `${endedAfter} milliseconds`);
});

test("listen a second time and after close is an error with a code", async () => {
  const { folder } = await pluginApp({ plugins: {} });
  const app = await createApp({ folder });
  await app.listen();
  await assert.rejects(app.listen(), isAppError("server.already_listening"));
  await app.close();
  await assert.rejects(app.listen(), isAppError("app.closed"));
});

test("a port that is taken is an error, the program can try again, and close still works", async () => {
  const { folder, port } = await pluginApp({ plugins: { survey: talking("survey") } });
  const other = createServer().listen(port, "127.0.0.1");
  await once(other, "listening");
  const app = await createApp({ folder });
  const before = process.listenerCount("SIGTERM");
  await assert.rejects(app.listen(), (error: AppError) => {
    assert.deepEqual(
      [error.code, error.problems],
      [
        "server.cannot_listen",
        [
          {
            code: "server.cannot_listen",
            message: `The app cannot listen at 127.0.0.1, port ${port}: EADDRINUSE.`,
            where: ["core.port"],
            fix: "stop the program that has the port, or choose another one in core.port.",
          },
        ],
      ],
    );
    return true;
  });
  assert.equal(process.listenerCount("SIGTERM"), before);
  await new Promise((closed) => other.close(closed));
  await app.listen();
  await app.close();
  assert.deepEqual(heard, ["survey starts", "survey stops"]);
});

test("an app that cannot be loaded gives one error with every problem", async () => {
  const { folder } = await pluginApp({
    plugins: { first: 'start: "no function"', second: "stop: 7", third: talking("third") },
  });
  await assert.rejects(createApp({ folder }), (error: AppError) => {
    assert.equal(error.code, "app.not_started");
    assert.deepEqual(
      error.problems.map(({ code, where }) => [code, where]),
      [
        ["plugin.load_failed", ["first: ./index.js"]],
        ["plugin.load_failed", ["second: ./index.js"]],
      ],
    );
    assert.match(error.message, /^The app cannot start\.\nerror plugin\.load_failed\n/u);
    return true;
  });
  assert.deepEqual(heard, []);
});

test("when a plugin cannot start, those that ran are stopped, and the error says which one it was", async () => {
  const broken = 'start() { throw new Error("no luck"); }';
  const { folder } = await pluginApp({ plugins: { first: talking("first"), second: broken } });
  await assert.rejects(createApp({ folder }), (error: AppError) => {
    assert.deepEqual(
      [error.code, error.problems.map(({ code }) => code)],
      ["app.not_started", ["plugin.start_failed"]],
    );
    assert.match(error.message, /second says: no luck/u);
    return true;
  });
  assert.deepEqual(heard, ["first starts", "first stops"]);
});

test("a plugin that cannot stop makes close reject, and the others are stopped all the same", async () => {
  const broken = 'stop() { throw new Error("no luck"); }';
  const { folder, port } = await pluginApp({ plugins: { first: talking("first"), second: broken } });
  const app = await createApp({ folder });
  await app.listen();
  await assert.rejects(app.close(), isAppError("app.not_stopped"));
  assert.deepEqual(heard, ["first starts", "first stops"]);
  await assert.rejects(statusOf(port));
});

test("a signal ends the start with its reason, before it and while a plugin starts, and nothing of it runs on", async () => {
  const aborts = "await globalThis.abortStart();";
  const { folder } = await pluginApp({
    plugins: { first: talking("first"), second: `async ${talking("second", aborts)}`, third: talking("third") },
  });
  const reason = new Error("The program changed its mind.");
  await assert.rejects(createApp({ folder, signal: AbortSignal.abort(reason) }), reason);
  assert.deepEqual(heard, []);

  const abort = new AbortController();
  Object.assign(globalThis, { abortStart: async () => abort.abort(reason) });
  await assert.rejects(createApp({ folder, signal: abort.signal }), reason);
  assert.deepEqual(heard, ["first starts", "second starts", "second stops", "first stops"]);
});

test("(S) apps that start at the same moment see neither the settings nor the errors of each other", async () => {
  const manifest = { settings: { type: "object", properties: { name: { type: "string" } } } };
  const says = 'start({ settings }) { globalThis.heard.push(settings.get("name")); }';
  const appNamed = (name: string) =>
    pluginApp({ plugins: { survey: says }, manifest, settings: { APP__SURVEY__NAME: name } });
  const [blue, green, broken] = await Promise.all([
    appNamed("blue"),
    appNamed("green"),
    pluginApp({ plugins: { late: 'get start() { throw new Error("no luck"); }' } }),
  ]);
  const [first, second, third, again] = await Promise.allSettled(
    [blue, green, broken, blue].map(({ folder }) => createApp({ folder })),
  );
  assert.deepEqual([...heard].sort(), ["blue", "blue", "green"]);
  assert.equal(third?.status, "rejected");
  for (const opened of [first, second, again]) {
    assert.ok(opened?.status === "fulfilled", String(opened?.status === "rejected" && opened.reason));
    await opened.value.close();
  }
});

test("the log gets every entry as one line, and one that throws does not harm the app", async () => {
  const { folder, port } = await pluginApp({
    plugins: {},
    files: { "package.json": { type: "module", version: "2.1.0" } },
  });
  const lines: string[] = [];
  const app = await createApp({
    folder,
    log: {
      write(line) {
        lines.push(line);
        throw new Error("The disk is full.");
      },
    },
  });
  await app.listen();
  await app.close();
  assert.equal(lines.length, 1);
  const { time, ...entry } = JSON.parse(lines[0] ?? "");
  assert.ok(lines[0]?.endsWith("}\n") && Date.parse(time) > 0);
  assert.deepEqual(entry, { level: "info", event: "server.listening", release: "2.1.0", values: { port } });
});

test("(S) in production, each start says in the log that strangers can sign up, and with which role", async () => {
  const roles = `import { defineRole } from "@unpublished/contracts";
    export const customer = defineRole("customer", { grants: [] });`;
  const { folder } = await pluginApp({
    plugins: {},
    files: { "access/roles.ts": roles },
    settings: {
      ...{ APP__CORE__ENVIRONMENT: "production", APP__CORE__HOST: "127.0.0.1" },
      ...{ APP__CORE__PUBLIC_URL: "https://desk.example.com", APP__CORE__APP_KEY: "env:KEY" },
      ...{ KEY: "a key for these tests alone, long", APP__CORE__SIGN_UP: "true", APP__CORE__SIGN_UP_ROLE: "customer" },
    },
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(import.meta.dirname, "../../../contracts"), join(folder, "node_modules/@unpublished/contracts"));
  const lines: string[] = [];
  const app = await createApp({ folder, log: { write: (line) => lines.push(line) } });
  await app.close();
  const allowed = lines.map((line) => JSON.parse(line)).filter(({ event }) => event === "security.allowed");
  const [{ time: _, release: __, ...entry } = assert.fail(lines.join(""))] = allowed;
  assert.deepEqual(entry, {
    ...{ level: "info", event: "security.allowed", role: "customer", values: { setting: "signUp" } },
  });
});

test("a log that fails only later does not end the program", async () => {
  const { folder } = await pluginApp({ plugins: {} });
  const code = `const log = { write: async () => { throw new Error("The disk is full."); } };
    const app = await createApp({ folder, log });
    await app.listen();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await app.close();
    report("closed");`;
  const { status, reports } = await program(code, folder);
  assert.deepEqual([status, reports], [0, ["closed"]]);
});

test("what a plugin throws later in a timer of its own reaches the program, and the app goes on", async () => {
  const later = 'start() { setTimeout(() => { throw new Error("later"); }, 20); }';
  const { folder } = await pluginApp({ plugins: { survey: later } });
  const code = `const thrown = new Promise((resolve) => process.once("uncaughtException", resolve));
    const app = await createApp({ folder });
    report((await thrown).message);
    await app.close();
    report("closed");`;
  const { status, stdout, stderr, reports } = await program(code, folder);
  assert.deepEqual([status, stdout, stderr, reports], [0, "", "", ["later", "closed"]]);
});
