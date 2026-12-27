// An app that answers in production, as a process of its own (RFC 47 rules 1, 2 and 4, RFC 36 rules 1 to 3 and 5).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ana, codeOf, fromOutside, joined, known, secret, started } from "../support/app-with-rest.ts";
import { appWith, example, migrated, production } from "../support/example-app.ts";
import { addressFor, connected, freePort, get, run } from "../support/started-app.ts";

const versioned = { "package.json": { type: "module", version: "2027.1.3" } };
const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };

const readiness = async (port: number) => Object.values(await get(port, "/.ready")).slice(0, 2);
/** With REST, and somebody who may open tickets. */
async function restInProduction(t: TestContext, script = known) {
  const app = await started(t, script, { ...inProduction, LEAKED: secret.join("") }, versioned);
  return { ...app, member: await joined(app.database, app.workspace, ana, "agent") };
}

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

// It takes 5 seconds: whoever sends the requests has to learn first that the app stops (RFC 36 rule 37).
test("told to stop while a request runs, it says so, the answer arrives, and the port is free", async (t) => {
  const { send, member, rows, said, tell, ended, port, output } = await restInProduction(t);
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
  const lines = output.stdout.split("\n").filter((line) => line.startsWith("{"));
  const entries = lines.map((line) => {
    const { event, plugin, values = {} } = JSON.parse(line);
    const { milliseconds: _, ...same } = values; // The time that the start took.
    return [event, ...(plugin === undefined ? [] : [plugin]), ...Object.values(same)];
  });
  const version = /"engine":"postgres","version":"([\d.]+)"/u.exec(output.stdout)?.[1];
  assert.deepEqual(entries, [
    ["server.listening", port],
    ["start.app", "helpdesk", "2027.1.3", "0.0.0", "production"],
    ["start.database", "postgres", version],
    ["start.plugin", "rest", "0.0.0"],
    ["start.plugin", "spy", "none"],
    ["start.sign_up_off", "core.signUp"],
    ["app.running"],
    ["stop.begun", 1],
    ["stop.done"],
  ]);
});

test("four processes share the connections that were set, and each has one more for its signs of life", async (t) => {
  const app = await migrated(await appWith({ ...example, ...versioned }));
  const { variables, sendRaw } = await addressFor(t, app);
  const program = join(import.meta.dirname, "../../../../../tests/run-app/program.ts");
  // Each process begins with the same file, so there has to be one.
  const script = `process.execArgv.length = 0; process.argv.splice(1, 0, ${JSON.stringify(program)}); await import(process.argv[1]);`;
  const more = { APP__CORE__PROCESSES: "4", APP__CORE__DATABASE_CONNECTIONS: "42", APP__CORE__JOB_PLACES: "6" };
  const { said } = run(t, app, await freePort(), { ...inProduction, ...variables, ...more }, script);
  await said("helpdesk is running, with 4 processes\n");
  const rows = await sendRaw("SELECT name, connections FROM sys_process ORDER BY name");
  const name = hostname();
  assert.deepEqual(
    rows.map((row) => [row["name"], Number(row["connections"])]),
    [
      [`${name}/1`, 12],
      [`${name}/2`, 12],
      [`${name}/3`, 11],
      [`${name}/4`, 11],
    ],
  );
});
