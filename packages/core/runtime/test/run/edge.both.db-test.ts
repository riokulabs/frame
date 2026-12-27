// REST in an app that runs acts for whoever asks, and for nobody else (RFC 36 rules 22, 26 and 27, RFC 38 rules 5 and 8).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, codeOf, joined, type Sent, started, stranger, tom } from "../support/app-with-rest.ts";

test("(S) RFC 36 rule 26: what the settings of REST switch off has no address, also for whoever may do it", async (t) => {
  const { send, workspace, database } = await started(t);
  await joined(database, workspace, ana, "agent");
  assert.deepEqual((await send("GET", "/api/v1/teams", { as: ana })).status, 404);
  const made = await send("POST", "/api/v1/teams", { as: ana, body: { name: "Night" } });
  assert.deepEqual(made.status, 404);
  assert.equal((await send("GET", "/api/v1/tickets", { as: ana })).status, 200);
});

test("(S) a new ticket that is sent twice with one repeat key is saved once, for each person and only with the right to it", async (t) => {
  const { send, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const other = await joined(database, workspace, tom, "agent");
  const open = (name: string, as = ana) =>
    send("POST", "/api/v1/tickets", { as, body: { name }, headers: { "Idempotency-Key": '"one"' } });
  const [first, second] = [await open("Door"), await open("Door")];
  assert.deepEqual([first.status, second.status, second.json], [201, 201, first.json]);
  assert.equal(second.headers["location"], first.headers["location"]);
  assert.deepEqual(codeOf(await open("Window")), [422, "request.key_reused"]);
  // Somebody else has the same key and the same ticket by chance.
  const ofTom = await open("Door", tom);
  assert.equal(ofTom.status, 201);
  assert.notEqual(ofTom.json.id, first.json.id);
  const { tickets, actions } = await rows();
  assert.deepEqual(new Set(tickets.map(({ by }) => by)), new Set([member, other]));
  assert.deepEqual(actions, ["ticket.create", "ticket.create"]);
  await database.transaction(workspace, ({ build, run: change }) =>
    change(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspace).where("member_id", "=", member)),
  );
  assert.deepEqual(codeOf(await open("Door")), [403, "access.denied"]);
});

test("a request that is refused leaves no row, and a role that was taken away counts with the next one", async (t) => {
  const { send, link, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const ask = (more: Sent = {}) => send("POST", "/api/v1/tickets", { body: { name: "Door" }, ...more });
  const nothing = { tickets: [], actions: [] };

  assert.deepEqual(codeOf(await ask({ headers: await link() })), [401, "auth.required"]);
  const notIn = await ask({ as: stranger });
  assert.deepEqual(codeOf(notIn), [404, "workspace.not_found"]);
  assert.deepEqual(await rows(), nothing);

  assert.equal((await send("GET", "/api/v1/tickets", { as: ana })).status, 200);
  await database.transaction(workspace, ({ build, run: change }) =>
    change(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspace).where("member_id", "=", member)),
  );
  assert.deepEqual(codeOf(await ask({ as: ana })), [403, "access.denied"]);
  assert.deepEqual(codeOf(await send("GET", "/api/v1/tickets", { as: ana })), [403, "access.denied"]);
  assert.deepEqual(await rows(), nothing);

  // Without a workspace, the answer is the same but for its number.
  await database.transaction(workspace, ({ build, run: change }) =>
    change(build.deleteFrom("sys_member").where("workspace_id", "=", workspace).where("id", "=", member)),
  );
  const { request: _, ...gone } = (await ask({ as: ana })).json;
  const { request: _number, ...before } = notIn.json;
  assert.deepEqual(gone, before);
});
