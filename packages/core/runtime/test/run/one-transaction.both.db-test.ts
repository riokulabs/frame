// A request that reads asks the database in one transaction, and its rights are those of that transaction.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { DatabaseError } from "@unpublished/database";
import { databaseForRequest } from "../../src/run/request-database.ts";
import { ana, started } from "../support/app-with-rest.ts";

const agent = { user: ana, roles: ["agent"], known: ["agent"] };

test("(S) roles are looked up once in a transaction, and again in each new one: after a conflict, an action or a second", async (t) => {
  const { database, workspace } = await started(t);
  await addMember(database, workspace, agent);
  const change = (state: "active" | "inactive") =>
    database.transaction(workspace, ({ build, run }) =>
      run(build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspace)),
    );
  const own = databaseForRequest(database);
  const asker = (await own.memberOf(ana, workspace)) ?? assert.fail("no member");
  const bearers = own.bearersOf(asker);
  const mayAsk = async () => (await own.database.read(workspace, bearers)).length > 0;

  await change("inactive");
  let tries = 0;
  const conflict = new DatabaseError("database.conflict", "Two at once.", { code: "40001" });
  const seen: boolean[] = [];
  await own.database.read(workspace, async (session) => {
    seen.push((await bearers(session)).length > 0);
    tries += 1;
    if (tries === 1) {
      throw conflict;
    }
  });
  assert.deepEqual([seen.length, seen.at(-1)], [2, false]);

  await change("active");
  await own.renew();
  assert.equal(await mayAsk(), true);
  await change("inactive");
  const now = performance.now();
  const clock = t.mock.method(performance, "now", () => now + 1000);
  const stillMay = await mayAsk();
  clock.mock.restore(); // The connections need the real one to close.
  await own.end();
  await database.close(); // Its transaction has to be over before the test database is removed.
  assert.equal(stillMay, false);
});
