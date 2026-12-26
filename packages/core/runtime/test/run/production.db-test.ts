// An app that answers in production, as a process of its own (RFC 47 rules 1, 2 and 4, RFC 36 rules 1 to 3 and 5).
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { type TestContext, test } from "node:test";
import { makeTestDatabase } from "@unpublished/database";
import { ana, codeOf, fromOutside, joined, known, secret, started } from "../support/app-with-rest.ts";
import { atEnd } from "../support/at-end.ts";
import { appWith, example, listening, migrated, production } from "../support/example-app.ts";
import { addressFor, connected, freePort, get, run, variablesFor } from "../support/started-app.ts";
import { first, server, setup, watched } from "../support/watched-server.ts";

const versioned = { "package.json": { type: "module", version: "2027.1.3" } };
/** What the worker asks has tests of its own, and would come at any time here. */
const noJobs = { APP__CORE__JOB_PLACES: "0" };
const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };

/** Its plugin starts to the end when a line comes. */
const patientApp = async () =>
  migrated(
    await appWith({
      ...{ ...example, ...versioned },
      "app.config.json": { app: "helpdesk", plugins: ["survey"] },
      "node_modules/survey/package.json": { type: "module" },
      "node_modules/survey/plugin.manifest.json": { format: 1, key: "survey", module: "./index.js" },
      "node_modules/survey/index.js": `export default { key: "survey", start() {
        console.log("starting");
        return new Promise((goOn) => process.once("goOn", goOn));
      } };`,
    }),
  );
const readiness = async (port: number) => Object.values(await get(port, "/.ready")).slice(0, 2);
/** With REST, and somebody who may open tickets. */
async function restInProduction(t: TestContext, script = known) {
  const app = await started(t, script, { ...inProduction, LEAKED: secret.join("") }, versioned);
  return { ...app, member: await joined(app.database, app.workspace, ana, "agent") };
}

test("RFC 47 rules 1 and 2: it is not ready, then ready, the log has the port, and no table changes", async (t) => {
  const app = await patientApp();
  const { variables, changes, seen } = await addressFor(t, app);
  const port = await freePort();
  const { ended, said, tell, output } = run(t, app, port, { ...inProduction, ...variables, ...noJobs }, known);
  await said("starting\n");
  assert.deepEqual(await readiness(port), [503, "not ready"]);
  tell("goOn");
  await said("helpdesk is running\n");
  assert.deepEqual(await readiness(port), [200, "ready"]);
  tell("SIGTERM");
  assert.equal((await ended).status, 0);
  assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED");
  assert.deepEqual(listening(output.stdout), {
    entry: { level: "info", event: "server.listening", release: "2027.1.3", values: { port } },
    rest: "starting\nhelpdesk is running\n",
  });
  assert.equal(output.stderr, "");
  // Rows of the framework alone, and no CREATE, ALTER or DROP.
  assert.deepEqual(changes(), [
    ...[
      "INSERT INTO sys_process",
      "DELETE FROM sys_process",
      "INSERT INTO sys_directory",
      "INSERT INTO sys_workspace",
      "INSERT INTO sys_plan_now",
    ],
    "DELETE FROM sys_process",
  ]);
  assert.equal(seen.open, 0);
});

test("(S) RFC 36 rule 1: it listens at core.host alone", async (t) => {
  const { port } = await restInProduction(t);
  assert.equal(await connected("127.0.0.1", port), "connected");
  const others = Object.values(networkInterfaces())
    .flatMap((all) => all ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address);
  for (const address of ["127.0.0.2", ...others]) {
    assert.equal(await connected(address, port), "ECONNREFUSED", address);
  }
  assert.notEqual(await connected("::1", port), "connected");
});

test("RFC 47 rule 4: a ticket names its author, and nothing in a request changes an answer or its links", async (t) => {
  const { send, member, rows } = await restInProduction(t);
  const opened = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" } });
  const { id } = opened.json;
  assert.deepEqual([opened.status, opened.json], [201, { id, version: 1 }]);
  assert.equal(opened.headers["location"], `/api/v1/tickets/${id}`);
  await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" } });
  assert.deepEqual((await rows()).tickets, [
    { name: "Door", by: member },
    { name: "Door", by: member },
  ]);
  assert.deepEqual(codeOf(await send("GET", "/api/v1/tickets")), [401, "auth.required"]);

  const list = async (headers: Readonly<Record<string, string>>) => {
    const { status, json, headers: got } = await send("GET", `/api/v1/tickets?limit=1`, { as: ana, headers });
    // The mark in it is another one each time.
    return { status, records: json.records, link: String(got["link"]).replace(/(?<=after=)[^&>]+/, "…") };
  };
  const plain = await list({});
  assert.deepEqual([plain.status, plain.records.length], [200, 1]);
  assert.match(plain.link, /^<\/api\/v1\/tickets\?/);
  for (const headers of [
    { "X-Forwarded-Proto": "http" },
    { "X-Forwarded-Host": "evil.example" },
    { Forwarded: "for=198.51.100.7;host=evil.example;proto=http" },
    { Host: "evil.example" },
  ]) {
    assert.deepEqual(await list(headers), plain, JSON.stringify(headers));
    const made = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" }, headers });
    assert.deepEqual([made.status, made.headers["location"]], [201, `/api/v1/tickets/${made.json.id}`]);
  }
});

test("(S) no text of an error is in an answer or in the window, and nothing from outside says who asks", async (t) => {
  const { send, output } = await restInProduction(t);
  const answer = await send("POST", "/api/v1/tickets/leak", { as: ana });
  assert.deepEqual(codeOf(answer), [500, "action.failed"]);
  const everywhere = [answer.body, JSON.stringify(answer.headers), output.stdout, output.stderr].join("\n");
  for (const hidden of [...secret, "Cannot connect"]) {
    assert.equal(everywhere.includes(hidden), false, hidden);
  }
  const outside = await restInProduction(t, fromOutside);
  assert.deepEqual(codeOf(await outside.send("GET", "/api/v1/tickets", { as: ana })), [401, "auth.required"]);
});

test("(S) RFC 47 rules 8 and 9: the log says once that a proxy has no name, and never an address", async (t) => {
  const { send, output, tell, ended } = await restInProduction(t);
  const headers = { "X-Forwarded-For": "198.51.100.7" };
  for (const _ of [1, 2]) {
    assert.equal((await send("GET", "/api/v1/tickets", { as: ana, headers })).status, 200);
  }
  const spied = await send("GET", "/api/spy", { as: ana, headers });
  assert.equal(spied.status, 200);
  tell("SIGTERM");
  await ended;
  const warnings = output.stdout.split("\n").filter((line) => line.includes("server.unknown_proxy"));
  assert.deepEqual(
    warnings.map((line) => ({ ...JSON.parse(line), time: "" })),
    [{ time: "", level: "warn", event: "server.unknown_proxy", release: "2027.1.3" }],
  );
  for (const text of [output.stdout, output.stderr, spied.body]) {
    assert.doesNotMatch(text, /198\.51\.100\.7|127\.0\.0\.1/);
  }
});

// It takes 5 seconds: whoever sends the requests has to learn first that the app stops (RFC 36 rule 37).
test("told to stop while a request runs, it says so, the answer arrives, and the port is free", async (t) => {
  const { send, member, rows, said, tell, ended, port } = await restInProduction(t);
  const answer = send("POST", "/api/v1/tickets/linger", { as: ana });
  await said("waiting\n");
  tell("SIGTERM");
  while ((await readiness(port))[0] === 200) {
    // The signal is on its way.
  }
  assert.deepEqual(await readiness(port), [503, "not ready"]);
  tell("goOn");
  assert.equal((await answer).status, 204);
  assert.deepEqual((await rows()).tickets, [{ name: "Slow", by: member }]);
  assert.equal((await ended).status, 0);
  assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED");
});

test("RFC 36 rule 2: while the database does not fit, nothing listens", async (t) => {
  const app = await patientApp();
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  atEnd(t, remove);
  const between = await watched(t, server);
  const port = await freePort();
  const { ended, said, tell } = run(t, app, port, { ...inProduction, ...variablesFor(name, between.port) }, known);
  await said("waiting migration.not_applied\n", "stderr");
  assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED");
  tell("SIGTERM");
  const { status, stdout } = await ended;
  assert.deepEqual([status, stdout], [0, ""]);
});

test("RFC 36 rule 2: a port that is taken ends it with one problem, and no plugin has begun", async (t) => {
  const app = await patientApp();
  const { variables, seen } = await addressFor(t, app);
  const port = await freePort();
  const taken = createServer().listen(port, "127.0.0.1");
  await once(taken, "listening");
  atEnd(t, () => taken.close());
  assert.deepEqual(await run(t, app, port, { ...inProduction, ...variables }, known).ended, {
    ...{ status: 1, stdout: "" },
    stderr: `error server.cannot_listen
  The app cannot listen at 127.0.0.1, port ${port}: EADDRINUSE.
  Where: core.port
  Fix: stop the program that has the port, or choose another one in core.port.
`,
  });
  assert.equal(seen.open, 0);
});
