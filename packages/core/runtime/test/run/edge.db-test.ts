// REST in an app that runs acts for whoever asks, and for nobody else (RFC 36 rules 22, 26 and 27, RFC 38 rules 5 and 8).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ana,
  codeOf,
  fromOutside,
  joined,
  kim,
  known,
  type Sent,
  secret,
  started,
  stranger,
  tom,
} from "../support/app-with-rest.ts";
import { connected } from "../support/started-app.ts";

test("a person opens a ticket and reads it over REST, and it says who opened it", async (t) => {
  const { send, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const { json: mia } = await send("POST", "/api/v1/customers", { as: ana, body: { name: "Mia" } });
  const opened = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door", customer: mia.id } });
  const { id } = opened.json;
  assert.deepEqual([opened.status, opened.json], [201, { id, version: 1 }]);
  assert.equal(opened.headers["location"], `/api/v1/tickets/${id}`);
  assert.deepEqual(await rows(), {
    ...{ tickets: [{ name: "Door", by: member }], actions: ["customer.create", "ticket.create"] },
  });

  const one = await send("GET", `/api/v1/tickets/${id}`, { as: ana });
  const { name, customer, status, createdBy } = one.json;
  assert.deepEqual([one.status, name, customer, status, createdBy], [200, "Door", mia.id, "open", member]);
  const list = await send("GET", "/api/v1/tickets?filter[status]=open", { as: ana });
  assert.deepEqual([list.status, list.json.records], [200, [one.json]]);
});

test("RFC 24 rule 28: a ticket that is sent twice with its ID is saved once, and the second answer is as the first", async (t) => {
  const { send, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const id = "019b0000-0000-7000-8000-0000000000e1";
  const open = (name: string) => send("POST", "/api/v1/tickets", { as: ana, body: { id, name } });
  for (const opened of [await open("Door"), await open("Door")]) {
    assert.deepEqual([opened.status, opened.json], [201, { id, version: 1 }]);
    assert.equal(opened.headers["location"], `/api/v1/tickets/${id}`);
  }
  assert.deepEqual(codeOf(await open("Window")), [409, "data.conflict"]);
  assert.deepEqual(await rows(), { tickets: [{ name: "Door", by: member }], actions: ["ticket.create"] });
});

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

test("200 requests of two people at once: each gets only their own tickets, over the connections of one pool", async (t) => {
  const { send, workspace, database, seen } = await started(t, known, { APP__CORE__DATABASE_CONNECTIONS: "3" });
  await joined(database, workspace, tom, "guest");
  await joined(database, workspace, kim, "guest");
  for (const [as, name] of [
    [tom, "of Tom"],
    [kim, "of Kim"],
    [tom, "of Tom"],
  ] as const) {
    assert.equal((await send("POST", "/api/v1/tickets", { as, body: { name } })).status, 201);
  }
  const answers = await Promise.all(
    Array.from({ length: 200 }, async (_, index) => {
      const { status, json } = await send("GET", "/api/v1/tickets", { as: index % 2 === 0 ? tom : kim });
      return [status, json.records?.map(({ name }: { name: string }) => name)];
    }),
  );
  const expected = Array.from({ length: 100 }, () => [
    [200, ["of Tom", "of Tom"]],
    [200, ["of Kim"]],
  ]).flat();
  assert.deepEqual(answers, expected);
  // A second pool would have three of its own. The one more is there if somebody waited for a second: over that one, the pool
  // asks whether the server still answers.
  assert.ok(seen.open === 3 || seen.open === 4, String(seen.open));
});

test("whoever gets no connection of the pool hears that the app is busy, and each another time to come back", async (t) => {
  const { send, workspace, database, holdAt } = await started(t, known, { APP__CORE__DATABASE_CONNECTIONS: "1" });
  await joined(database, workspace, ana, "agent");
  const held = holdAt("sys_member_role");
  const first = send("GET", "/api/v1/tickets", { as: ana });
  const letGo = await held;
  const refused = await Promise.all(Array.from({ length: 12 }, () => send("GET", "/api/v1/tickets", { as: ana })));
  letGo();
  assert.equal((await first).status, 200);
  // Without the word of the pool, it would be `workspace.unavailable`, and one second for all.
  for (const answer of refused) {
    assert.deepEqual(codeOf(answer), [503, "system.busy"]);
  }
  const seconds = refused.map(({ headers }) => Number(headers["retry-after"]));
  assert.ok(seconds.every((after) => after >= 1 && after <= 5) && new Set(seconds).size > 1, String(seconds));
});

test("(S) an edge finds neither the asker nor the workspace, and its context is of no use after the answer", async (t) => {
  const { send, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const first = await send("GET", "/api/spy", { as: ana });
  const second = await send("GET", "/api/spy", { as: ana });
  const names = ["actions", "described", "failed", "failureOf", "find", "linkTo", "run", "settings", "use"];
  assert.deepEqual([first.json.names, second.json.names], [names, names]);
  for (const hidden of [ana, member, workspace, ...secret]) {
    assert.equal(second.json.shown.includes(hidden), false, hidden);
  }
  const over = "This request has its answer already. Nothing runs for it any more.";
  assert.deepEqual(second.json.late, [over, over]);
  assert.deepEqual(await rows(), { tickets: [], actions: [] });
});

test("(S) nothing that runApp is given from outside says who asks", async (t) => {
  const { send, link, workspace, database, rows } = await started(t, fromOutside);
  await joined(database, workspace, ana, "agent");
  const answer = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" }, headers: await link() });
  assert.deepEqual(codeOf(answer), [401, "auth.required"]);
  assert.deepEqual(await rows(), { tickets: [], actions: [] });
});

test("(S) an error with a secret in it shows it nowhere, also with a line break inside", async (t) => {
  for (const leaked of [secret.join(""), secret.join("\n")]) {
    const { send, workspace, database, rows, output } = await started(t, known, { LEAKED: leaked });
    await joined(database, workspace, ana, "agent");
    const answer = await send("POST", "/api/v1/tickets/leak", { as: ana });
    assert.deepEqual(codeOf(answer), [500, "action.failed"]);
    assert.match(output.stderr, /\n {2}Where: actions\/ticket\.ts:\d+:\d+/); // So the developer finds it.
    for (const hidden of [...secret, "Cannot connect"]) {
      const everywhere = [answer.body, JSON.stringify(answer.headers), output.stdout, output.stderr].join("\n");
      assert.equal(everywhere.includes(hidden), false, hidden);
    }
    assert.deepEqual(await rows(), { tickets: [], actions: [] });
  }
});

test("a request that runs while the app stops gets its answer, and its row stays", async (t) => {
  const { send, workspace, database, rows, said, tell, ended, port, seen } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const answer = send("POST", "/api/v1/tickets/linger", { as: ana });
  await said("waiting\n");
  tell("SIGTERM");
  while ((await connected("127.0.0.1", port)) !== "ECONNREFUSED") {
    // The process ends by itself after a while, so this ends too.
  }
  tell("goOn");
  assert.equal((await answer).status, 204);
  assert.deepEqual(await rows(), { tickets: [{ name: "Slow", by: member }], actions: ["ticket.linger"] });
  assert.equal((await ended).status, 0);
  assert.deepEqual([await connected("127.0.0.1", port), seen.open], ["ECONNREFUSED", 0]);
});
