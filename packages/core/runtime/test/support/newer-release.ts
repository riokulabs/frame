// A database that a test can change for a newer release, at any time.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { expand, makeTestDatabase, readHistory } from "@unpublished/database";
import { atEnd } from "./at-end.ts";
import { first, setup } from "./watched-server.ts";

/** It has the migrations of the app. `contractNewer` writes that a migration which this release does not know took something away. */
export async function databaseWithJournal(t: TestContext, app: string) {
  const { name, remove, send } = await makeTestDatabase({ ...setup, name: first });
  atEnd(t, remove);
  const read = await readHistory(app);
  assert.ok(read.ok);
  const outcome = await expand({ database: { ...setup, name }, history: read.history });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const contractNewer = () =>
    send(`INSERT INTO sys_migration (migration, part, step, name, started_at, finished_at)
      VALUES ('sha256:newer', 'contract', 'end', '20270101000000-newer', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`);
  return { name, contractNewer };
}
