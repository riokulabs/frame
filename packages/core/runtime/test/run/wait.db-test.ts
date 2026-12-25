// The attempts to open the database of an app, on a real server. The test does what happens in the pauses.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { expand, makeTestDatabase, readHistory } from "@unpublished/database";
import { attemptsToOpen } from "../../src/run/open.ts";
import { waitUntilOpen } from "../../src/run/wait.ts";
import { atEnd } from "../support/at-end.ts";
import { appWith, example, migrated } from "../support/example-app.ts";
import { engine, first, server, setup, watched } from "../support/watched-server.ts";

const rest = { keyOf: () => undefined };

async function databaseAndHistory(t: TestContext) {
  const read = await readHistory(await migrated(await appWith(example)));
  assert.ok(read.ok);
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  atEnd(t, remove);
  const { history } = read;
  return {
    name,
    history,
    migrate: async () => assert.ok((await expand({ database: { ...setup, name }, history })).ok),
  };
}

/** None of these tests signs anybody in or reads a page. */
const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const keys = { markKeys: [], accountKeys: { tries: key, known: key } };

test(`${engine}: RFC 20 rule 37: after ten attempts there is one open connection, and not ten`, async (t) => {
  const { name, history, migrate } = await databaseAndHistory(t);
  const { seen, port } = await watched(t, server);
  const attempts = attemptsToOpen({ ...setup, ...rest, name, port, max: 3 }, history, keys);
  const said: string[] = [];
  let pauses = 0;
  const opened = await waitUntilOpen(
    attempts,
    ({ code }) => said.push(code),
    new AbortController().signal,
    async () => {
      pauses += 1;
      assert.deepEqual(seen, { opened: 1, open: 1, goodbyes: 0 });
      await (pauses === 10 ? migrate() : undefined);
    },
  );
  assert.deepEqual([opened?.ok, pauses, said], [true, 10, ["migration.not_applied"]]);
  await attempts.giveUp();
});

test(`${engine}: RFC 20 rule 37: a connection that is cut while it says that it uses the release: it goes on waiting`, async (t) => {
  const { name, history, migrate } = await databaseAndHistory(t);
  await migrate();
  const { port, cutAt } = await watched(t, server);
  cutAt("INSERT INTO sys_process");
  const attempts = attemptsToOpen({ ...setup, ...rest, name, port, max: 3 }, history, keys);
  const said: string[] = [];
  const opened = await waitUntilOpen(
    attempts,
    ({ code }) => said.push(code),
    new AbortController().signal,
    async () => {},
  );
  assert.equal(opened?.ok, true);
  assert.match(said.join(), /^database\.(?:unavailable|outcome_unknown)$/u);
  await attempts.giveUp();
});

test(`${engine}: RFC 20 rule 40: a certificate that is not accepted is named by its code`, async (t) => {
  const { name, history } = await databaseAndHistory(t);
  const { tls: _, ...encrypted } = setup;
  const opened = await attemptsToOpen({ ...encrypted, ...rest, name, max: 1 }, history, keys).attempt();
  assert.ok(!opened.ok);
  assert.equal(
    opened.problem.message,
    "The database cannot be used now, so no plugin was started. The reason has the code DEPTH_ZERO_SELF_SIGNED_CERT.",
  );
});

test(`${engine}: once the database is open, the app looks whether the months of the history are there, and lets that end`, async (t) => {
  const { name, history, migrate } = await databaseAndHistory(t);
  await migrate();
  const { seen, port, holdAt } = await watched(t, server);
  const looking = holdAt("sys_change_large");
  const attempts = attemptsToOpen({ ...setup, ...rest, name, port, max: 3 }, history, keys);
  assert.equal((await attempts.attempt()).ok, true);
  const letGo = await looking;
  const over = attempts.giveUp();
  letGo();
  await over;
  // Nothing was broken off: the server heard goodbye on each connection.
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual([seen.open, seen.goodbyes], [0, seen.opened]);
});
