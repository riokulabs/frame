// An app that is asked to stop while it waits for its database, or that finds a server that is too old (RFC 20 rules 38
// and 41). No other package can read the rows of the processes, so what the app asks of the server shows them.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { appWith, example, migrated, stopWhenItWaits } from "../support/example-app.ts";
import { addressFor, development, freePort, run, variablesFor } from "../support/started-app.ts";
import { engine, first, server, watched } from "../support/watched-server.ts";

/** Stops as with a signal, each time that the test says so. */
const script = `import { runApp } from "@unpublished/runtime";
  process.stdin.on("data", () => { process.emit("SIGTERM"); });
  await runApp(process.argv[1]);`;
const start = (t: TestContext, app: string, variables: Readonly<Record<string, string>>, code = script) =>
  run(t, app, 3000, { ...development, ...variables }, code);

const announced = ["INSERT INTO sys_process", "DELETE FROM sys_process WHERE seen_at"];
const withdrawn = [...announced, "DELETE FROM sys_process WHERE id"];

/** An app with one migration more than its database, so it says that it uses its release, and then waits. */
async function waitingApp(t: TestContext) {
  const app = await migrated(await appWith(example));
  const address = await addressFor(t, app);
  const team = example["schema/sales/team.json"];
  const city = { id: "fld_team_city", name: "city", type: "string", personal: false };
  await writeFile(join(app, "schema/sales/team.json"), JSON.stringify({ ...team, fields: [...team.fields, city] }));
  await migrated(app, "second");
  const started = start(t, app, address.variables);
  await started.said("waiting migration.not_applied\n", "stderr");
  return { ...address, ...started };
}
/** Fails at once if the app ends without it. */
const before = <T>(ended: Promise<unknown>, held: Promise<T>): Promise<T> =>
  Promise.race([held, ended.then(() => assert.fail("The app ended before that."))]);
const reasons = (stderr: string) => stderr.match(/^(?:waiting|error|warning) \S+$/gmu);

test(`${engine}: RFC 20 rule 41: a stop between two attempts ends it with 0, and its row is gone`, async (t) => {
  const { processes, seen, tell, ended } = await waitingApp(t);
  assert.deepEqual(processes(), announced);
  tell();
  const { status, stdout, stderr } = await ended;
  assert.deepEqual([status, stdout, reasons(stderr)], [0, "", ["waiting migration.not_applied"]]);
  assert.deepEqual(processes(), withdrawn);
  assert.deepEqual(seen, { opened: 1, open: 0, goodbyes: 1 });
});

test(`${engine}: RFC 20 rule 41: a stop while the row is being written takes it away after that`, async (t) => {
  const app = await migrated(await appWith(example));
  const { variables, holdAt, processes } = await addressFor(t, app);
  const held = holdAt("INSERT INTO sys_process");
  const { tell, ended } = start(t, app, variables);
  const letGo = await before(ended, held);
  tell();
  await pause(200); // Time for a mistake: to take the row away before it is there.
  assert.deepEqual(processes(), ["INSERT INTO sys_process"]);
  letGo();
  assert.deepEqual(await ended, { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(processes(), withdrawn);
});

test(`${engine}: RFC 20 rule 41: when the row cannot be taken away, it ends after a second, or at the second stop`, async (t) => {
  for (const [stops, least, most] of [
    [1, 900, 4_000],
    [2, 0, 900],
  ] as const) {
    const { holdAt, tell, ended } = await waitingApp(t);
    const held = holdAt("DELETE FROM sys_process WHERE id");
    const began = performance.now();
    tell();
    await before(ended, held);
    if (stops === 2) {
      tell();
    }
    const { status, stdout } = await ended;
    const took = performance.now() - began;
    assert.deepEqual([status, stdout], [0, ""]);
    assert.ok(took >= least && took < most, `${stops}: ${took} ms`);
  }
});

test(`${engine}: RFC 20 rule 41: a stop before the database is opened ends it with 0, without a connection`, async (t) => {
  const { seen, port } = await watched(t, server);
  const early = `import { runApp } from "@unpublished/runtime";
    const running = runApp(process.argv[1]); process.emit("SIGTERM"); await running;`;
  const app = await migrated(await appWith(example));
  assert.deepEqual(await start(t, app, variablesFor(first, port), early).ended, { status: 0, stdout: "", stderr: "" });
  assert.equal(seen.opened, 0);
});

/** The same answer, with an older version in it. A text of six characters has its length in front. */
const older = (answer: Buffer) =>
  Buffer.from(
    answer
      .toString("latin1")
      .replace(/(?<=\0\0\0.)1\d{5}/u, "150000")
      .replace(/\d\d(?=\.\d+\.\d+-MariaDB)/u, "10"),
    "latin1",
  );
test(`${engine}: RFC 20 rule 38: a server that is too old ends it with 1 and the reason, and no row is written`, async (t) => {
  const { seen, processes, port } = await watched(t, server, older);
  const app = await migrated(await appWith(example));
  const { status, stdout, stderr } = await start(t, app, variablesFor(first, port)).ended;
  const install = { postgres: "PostgreSQL 16", mariadb: "MariaDB 11.8" }[engine];
  assert.deepEqual([status, stdout], [1, ""]);
  assert.equal(
    stderr,
    `error database.unsupported_server
  This server is not supported. Install ${install} or later.
  Where: settings["core"]
  Fix: do that, or name another server in "databaseHost" and "databasePort".
`,
  );
  assert.deepEqual([processes(), seen.open], [[], 0]);
});

test(`${engine}: RFC 20 rule 41: a stop right before the first plugin starts also takes the row away`, async (t) => {
  const app = await migrated(await appWith(example));
  const { variables, processes } = await addressFor(t, app);
  const port = await freePort();
  // The app listens by then, and says so.
  const whenItListens = `${stopWhenItWaits.replace("waiting ", "This app runs ")} ${script}`;
  const { status, stdout } = await run(t, app, port, { ...development, ...variables }, whenItListens).ended;
  assert.deepEqual([status, stdout, processes()], [0, "", withdrawn]);
});
