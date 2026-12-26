// The help desk of the guides over REST, with its records in a database: from a real request to the rows on the server.
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { makeFinder, makeRecordStore } from "@unpublished/data";
import { openFor } from "./support/database.ts";
import { ana, atFreePort, failureIn, type Sent, sender, tom } from "./support/help-desk/client.ts";
import { mia, type OpenStore, personOf, workspaceId } from "./support/help-desk/help-desk.ts";
import { startHelpDesk } from "./support/help-desk/start.ts";

const given = process.env["TEST_DATABASE"] ?? assert.fail("Run this test with: node --run test:db");

/** Between the app and the server, so that a test can cut the line and mend it again. */
async function lineTo({ host, port }: { host: string; port: number }) {
  const sockets = new Set<Socket>();
  let isCut = false;
  const line = createServer((near) => {
    const far = connect(port, host);
    for (const [one, other] of [
      [near, far],
      [far, near],
    ] as const) {
      sockets.add(one);
      one
        .on("error", () => {})
        .on("close", () => {
          sockets.delete(one);
          other.destroy();
        });
      one.pipe(other);
    }
    if (isCut) {
      near.destroy();
    }
  });
  await once(line.unref().listen(0, "127.0.0.1"), "listening");
  return {
    port: (line.address() as AddressInfo).port,
    cut() {
      isCut = true;
      for (const socket of sockets) {
        socket.destroy();
      }
    },
    mend() {
      isCut = false;
    },
    close: () => line.close(),
  };
}

async function openDesk(t: TestContext) {
  const server = JSON.parse(given);
  const line = await lineTo(server);
  process.env["TEST_DATABASE"] = JSON.stringify({ ...server, host: "127.0.0.1", port: line.port });
  let giveTo = async (_member: string | undefined): Promise<void> => {};
  let rowsIn = async (_workspace: string): Promise<Record<string, Record<string, unknown>[]>> => ({});
  const openStore: OpenStore = async ({ model, actions, ruleOf, pastOf, everywhere, uses, wholly }) => {
    const opened = await openFor(t, model);
    rowsIn = opened.rowsIn;
    const { database, tables } = opened;
    giveTo = async (member) => {
      await database.transaction(workspaceId, ({ build, run }) =>
        run(build.updateTable("ticket").set({ created_by: member }).where("workspace_id", "=", workspaceId)),
      );
    };
    const access = { ruleOf, pastOf, everywhere, uses, wholly };
    const { find } = makeFinder({ model, tables, access });
    return {
      data: makeRecordStore(database, { model, tables, access, catalog: actions.catalog }),
      find: (question, asking) => find(database, workspaceId, question, asking),
    };
  };
  const { port: own, started: desk } = await atFreePort((free) => startHelpDesk(free, openStore));
  t.after(() => desk.stop());
  t.after(line.close); // Last, because the test database is removed over this line.
  const send = sender(own);
  const rows = () => rowsIn(workspaceId);
  // Mia has no ID that the test knows, because the database began empty.
  const { status, text } = await send({ path: "/api/v1/customers/register", body: caller, headers: ana });
  assert.deepEqual([status, text], [204, ""]);
  const [customer] = (await rows())["customer"] ?? [];
  return { send, line, rows, giveTo, requester: String(customer?.["id"]) };
}
const caller = { name: "Mia", email: "mia@example.com" };
const author = personOf("ana")?.member;
/** With letters, a quote mark and an emoji that a database could change. */
const ticket = { subject: `Die Tür "klemmt", sagt José 🚪`, priority: "high" };

test("S-043: a ticket sent over REST is in the database when the answer comes, and can be read", async (t) => {
  const { send, rows, giveTo, requester } = await openDesk(t);
  const { status, headers, text } = await send({ body: { ...ticket, requester }, headers: ana });
  const saved = await rows();
  const { id, ...others } = JSON.parse(text);
  assert.deepEqual([status, headers.location, others], [201, `/api/v1/tickets/${id}`, { version: 1 }]);

  assert.equal(saved["ticket"]?.length, 1);
  assert.partialDeepStrictEqual(saved["ticket"], [
    {
      ...{ workspace_id: workspaceId, id, version: 1, created_by: author, updated_by: author },
      ...{ ...ticket, requester_id: requester, resolution: null, status: "st_open" },
    },
  ]);
  const history = saved["sys_commit"]?.map(({ action, cause, member, parts }) => ({ action, cause, member, parts }));
  const by = { kind: "member", member: author };
  assert.deepEqual(
    history?.toSorted((a, b) => (String(a.action) < String(b.action) ? -1 : 1)),
    [
      { action: "customer.register", cause: "request", member: author, parts: [{ name: "customer.register", by }] },
      { action: "ticket.create", cause: "request", member: author, parts: [{ name: "ticket.create", by }] },
    ],
  );

  const read = await send({ method: "GET", path: `/api/v1/tickets/${id}`, headers: ana });
  assert.equal(read.status, 200);
  const { createdAt, updatedAt, ...record } = JSON.parse(read.text);
  assert.equal(createdAt, saved["ticket"]?.[0]?.["created_at"]);
  assert.equal(updatedAt, createdAt);
  assert.deepEqual(record, {
    ...{ ...ticket, id, version: 1, createdBy: author, updatedBy: author, resolution: null, status: "open" },
    requester, // An agent may read every customer.
  });

  // Tom may read his own tickets and no customer. He may open none, so the test makes this one his.
  await giveTo(personOf("tom")?.member);
  const ofTom = await send({ method: "GET", path: `/api/v1/tickets/${id}`, headers: tom });
  assert.equal(ofTom.status, 200);
  const { requester: hidden, restricted } = JSON.parse(ofTom.text);
  assert.deepEqual([hidden, restricted], [{ unavailable: true }, ["priority"]]);
  assert.ok(!ofTom.text.includes(requester), ofTom.text);
});

test("(S) S-043: whoever may not, or sends something wrong, is refused, and every table is as before", async (t) => {
  const { send, rows, requester } = await openDesk(t);
  const before = await rows();
  const body = { ...ticket, requester };
  const refused: readonly [sent: Sent, status: number, code: string, fields?: string[]][] = [
    [{ body, headers: tom }, 403, "access.denied"],
    [{ body: { ...body, priority: "urgent" }, headers: ana }, 422, "input.invalid", ["priority"]],
    [{ body: { ...body, requester: mia }, headers: ana }, 404, "data.not_found", ["requester"]],
  ];
  for (const [sent, status, code, fields] of refused) {
    const heard = await send(sent);
    const failure = failureIn(heard.text);
    assert.deepEqual([heard.status, failure.code, failure.fields], [status, code, fields]);
    assert.deepEqual(await rows(), before, code);
  }
});

test("S-043: without the database, the ticket is refused, and it is not there later either", async (t) => {
  const { send, line, rows, requester } = await openDesk(t);
  const before = await rows();
  line.cut();
  const heard = await send({ body: { ...ticket, requester }, headers: ana });
  assert.deepEqual([heard.status, failureIn(heard.text).code], [503, "workspace.unavailable"]);
  line.mend();
  // Between two tries, the pool may pause for longer than a caller waits.
  let after = await rows().catch(() => undefined);
  for (let tries = 0; tries < 5 && after === undefined; tries += 1) {
    after = await rows().catch(() => undefined);
  }
  assert.deepEqual(after, before);
  // The app needs no new start.
  assert.equal((await send({ body: { ...ticket, requester }, headers: ana })).status, 201);
  assert.equal((await rows())["ticket"]?.length, 1);
});
