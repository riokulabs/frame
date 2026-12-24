// A process that can start no other program (RFC 33 rules 18 and 19). It needs no database: a server is made up.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { startGuarded } from "../../src/guard/start.ts";

const folder = mkdtempSync(join(tmpdir(), "guard-"));
after(() => rmSync(folder, { recursive: true, force: true }));
let reached = 0;
const server = createServer((socket) => {
  reached += 1;
  socket.end("hello");
});
await once(server.listen(0, "127.0.0.1"), "listening");
after(() => server.close());
const { port } = server.address() as AddressInfo;
const setups = join(folder, "setups.json");
const login = { user: "tests", password: "its password", database: "tests" };
writeFileSync(setups, JSON.stringify([{ engine: "postgres", host: "127.0.0.1", port, ...login }]));

/** Runs this code as a file of its own. */
async function run(code: string, more: NodeJS.ProcessEnv = {}) {
  const file = join(folder, "plugin.mjs");
  writeFileSync(file, code);
  const { child, outsideCalls } = startGuarded(file, { ...process.env, APP_TEST_SETUPS_FILE: setups, ...more });
  let output = "";
  child.stdout?.on("data", (data) => {
    output += data;
  });
  const [status] = await once(child, "close", { signal: AbortSignal.timeout(20_000) });
  return { status, output, calls: await outsideCalls };
}

const tries = `
  import * as programs from "node:child_process";
  import { connect } from "node:net";
  import { Worker } from "node:worker_threads";
  const codes = [];
  for (const start of [
    () => programs.spawn("ls", ["my-secret"]),
    () => programs.execSync("ls my-secret"),
    () => programs.fork("x.js"),
    () => new Worker("1", { eval: true }),
  ]) {
    try { start(); codes.push("started"); } catch (error) { codes.push(error.code + " " + error.permission); }
  }
  connect(1, "127.0.0.1").on("error", (error) => {
    codes.push(error.code);
    connect(${port}, "127.0.0.1").on("data", (data) => {
      codes.push(String(data));
      process.stdout.write(JSON.stringify(codes), () => process.exit(3));
    });
  });`;
const denied = ["ChildProcess", "ChildProcess", "ChildProcess", "WorkerThreads"].map((of) => `ERR_ACCESS_DENIED ${of}`);

test("(S) RFC 33 rules 18 and 19: another program, a worker and a connection are refused, and heard though all is caught", async () => {
  // What the environment allows would count as an option of the command.
  for (const more of [{}, { NODE_OPTIONS: "--allow-child-process --allow-worker" }]) {
    reached = 0;
    const { status, output, calls } = await run(tries, more);
    assert.deepEqual([JSON.parse(output), status, reached], [[...denied, "test.outside_call", "hello"], 3, 1]);
    assert.deepEqual(
      calls.map(({ what }) => what),
      ["program", "program", "program", "worker", "connection"],
    );
    for (const { place } of calls) {
      assert.match(place, /plugin\.mjs:\d+/);
      assert.doesNotMatch(place, /my-secret|127\.0\.0\.1/);
    }
  }
});

test("(S) RFC 33 rule 17: the network is closed before the first line runs, and names are too", async () => {
  const { output, calls } = await run(`
    import dns from "node:dns";
    import { lookup } from "node:dns/promises";
    const { lookup: kept } = dns.promises;
    for (const ask of [lookup, kept]) console.log(await ask("example.com").catch((error) => error.code));`);
  assert.equal(output, "test.outside_call\n".repeat(2));
  assert.deepEqual(
    calls.map(({ what }) => what),
    ["name", "name"],
  );
});

test("RFC 33 rule 19: files stay open, and asking what is permitted is no try", async () => {
  const { status, output, calls } = await run(`
    import { readFileSync, rmSync, writeFileSync } from "node:fs";
    const file = import.meta.filename + ".txt";
    writeFileSync(file, "written");
    console.log(readFileSync(file, "utf8"), process.permission.has("child"), process.permission.has("worker"));
    rmSync(file);`);
  assert.deepEqual([status, output, calls], [0, "written false false\n", []]);
});

test("(S) RFC 33 rule 19: what a plugin writes in the place of the calls ends nothing, and hides no call", async () => {
  const { status, calls } = await run(`
    import { spawn } from "node:child_process";
    import { writeSync } from "node:fs";
    for (const line of ["no JSON\\n", "\\n", "null\\n", "5\\n", "{}\\n", "[1]\\n", "without an end"]) writeSync(3, line);
    try { spawn("ls"); } catch {}
    writeSync(3, '{"what":');`);
  assert.equal(status, 0);
  assert.deepEqual(
    calls.map(({ what }) => what),
    ["program"],
  );
});

test("RFC 33 rule 19: files stay allowed, also when they are to be on the disk at once", async () => {
  const { status, output, calls } = await run(`
    import { fsyncSync, openSync, readFileSync, writeFileSync } from "node:fs";
    import { open, writeFile } from "node:fs/promises";
    const file = ${JSON.stringify(join(folder, "flushed.txt"))};
    await writeFile(file, "one", { flush: true });
    const handle = await open(file, "a");
    await handle.write(" two");
    await handle.sync();
    await handle.close();
    writeFileSync(file, " three", { flag: "a", flush: true });
    fsyncSync(openSync(file, "a"));
    process.stdout.write(readFileSync(file, "utf8"));`);
  assert.deepEqual({ status, output, calls }, { status: 0, output: "one two three", calls: [] });
});
