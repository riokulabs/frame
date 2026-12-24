// A ticket of the help desk is changed and closed over REST, with its records in memory (RFC 24 and RFC 37).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ana, atFreePort, failureIn, forAll, type Sent, sender, tom } from "./support/help-desk/client.ts";
import { mia, toms } from "./support/help-desk/help-desk.ts";
import { startHelpDesk } from "./support/help-desk/start.ts";

const nobodys = toms.replace(/.$/, "f");
const json = { ...forAll, "content-type": "application/json" };
type Who = Sent["headers"];

/** With one ticket of Ana beside the one of Tom that is always there. Both have version 1. */
async function open(t: TestContext) {
  const { port, started: desk } = await atFreePort((free) => startHelpDesk(free));
  t.after(() => desk.stop());
  const send = sender(port);
  const made = await send({ body: { subject: "The door", priority: "low", requester: mia }, headers: ana });
  const { id: anas } = JSON.parse(made.text);

  /** `seen` is what stands in `If-Match`. */
  const ask = async (who: Who, method: string, path: string, seen?: string, body?: object) => {
    const headers = { ...who, ...(seen === undefined ? {} : { "If-Match": seen }) };
    const heard = await send({ ...{ method, path: `/api/v1/tickets/${path}`, headers }, ...(body ? { body } : {}) });
    return { ...heard, body: JSON.parse(heard.text) };
  };
  const change = (who: Who, id: string, seen: string | undefined, body: object) => ask(who, "PATCH", id, seen, body);
  const move = (who: Who, path: string, seen: string | undefined, body: object = {}) =>
    ask(who, "POST", path, seen, body);
  const read = (id = toms) => ask(ana, "GET", id);
  /** Each has to be refused in this way, and nothing may be different afterwards. */
  const refused = async (asked: () => ReturnType<typeof ask>, status: number, expected: object) => {
    const before = structuredClone(desk.kept);
    const heard = await asked();
    assert.deepEqual(failureIn(heard.text), { status, retry: false, ...expected });
    assert.deepEqual(
      [heard.status, heard.headers],
      [status, { ...forAll, "content-type": "application/problem+json" }],
    );
    assert.deepEqual(desk.kept, before);
  };
  return { anas, change, move, read, refused };
}
const conflict = (version: number, changed: string[]) => ({
  ...{ title: "The record changed after you read it.", code: "data.version_conflict", current: { version, changed } },
});
const locked = { title: "Its state locks this ticket.", code: "data.locked" };
const denied = { title: "You may not do this.", code: "access.denied" };
const notThere = { title: "There is no such record: id.", code: "data.not_found", fields: ["id"] };

test("Ana changes a ticket with the version that she saw, and what she does not name stays", async (t) => {
  const { change, read } = await open(t);
  const { body: before } = await read();
  const changed = await change(ana, toms, '"1"', { priority: "low" });
  assert.deepEqual(
    [changed.status, changed.headers, changed.body],
    [200, { ...json, etag: '"2"' }, { id: toms, version: 2 }],
  );
  const now = await read();
  assert.deepEqual([now.headers.etag, now.body], ['"2"', { ...before, priority: "low", version: 2 }]);
  // The new one works at once, also with the mark that a program on the way puts before it. `null` empties a field.
  const emptied = await change(ana, toms, 'W/"2"', { priority: null });
  assert.deepEqual([emptied.status, emptied.headers.etag], [200, '"3"']);
  assert.deepEqual((await read()).body, { ...before, priority: null, version: 3 });
});

test("a change that changes nothing keeps the version", async (t) => {
  const { change, read } = await open(t);
  const { body: before } = await read();
  const same = await change(ana, toms, '"1"', { priority: "high" });
  assert.deepEqual([same.status, same.headers.etag, same.body], [200, '"1"', { id: toms, version: 1 }]);
  assert.deepEqual((await read()).body, before);
});

test("S-049.1: whoever did not see the last version is refused, and hears what changed since", async (t) => {
  const { change, move, refused } = await open(t);
  await change(ana, toms, '"1"', { priority: "low" });
  await refused(() => change(ana, toms, '"1"', { priority: "low" }), 412, conflict(2, ["priority"]));
  await change(ana, toms, '"2"', { subject: "The lamp is broken" });
  await refused(() => move(ana, `${toms}/close`, '"1"'), 412, conflict(3, ["subject", "priority"]));
  await refused(() => change(ana, toms, '"2"', { priority: "high" }), 412, conflict(3, ["subject"]));
  // Tom hears nothing of the priority, which he may not see.
  await refused(() => move(tom, `${toms}/reopen`, '"1"'), 412, conflict(3, ["subject"]));
  const missing = { title: "Say which version of the record you saw.", code: "data.version_required" };
  await refused(() => change(ana, toms, undefined, { priority: "high" }), 428, missing);
  await refused(() => move(ana, `${toms}/close`, undefined, { resolution: "done" }), 428, missing);
});

test("(S) S-049.1: two change the same version at the same moment, and one of them is saved", async (t) => {
  const { change, read } = await open(t);
  const answers = await Promise.all(["low", "normal"].map((priority) => change(ana, toms, '"1"', { priority })));
  assert.deepEqual(answers.map(({ status }) => status).toSorted(), [200, 412]);
  assert.equal((await read()).body.version, 2);
});

test("RFC 37 rule 11: a version that is none is refused, and so is one in the body", async (t) => {
  const { change, refused } = await open(t);
  const wrong = {
    title: 'If-Match: write one version in quotes, such as "7".',
    code: "request.invalid",
    fields: ["If-Match"],
  };
  for (const seen of ["*", '"1", "2"', '"0"', "1"]) {
    await refused(() => change(ana, toms, seen, { priority: "low" }), 400, wrong);
  }
  await refused(() => change(ana, toms, undefined, { priority: "low", version: 1 }), 400, {
    ...{ title: 'Body: the version of a record stands in the header If-Match, such as "7".', code: "request.invalid" },
    fields: ["version"],
  });
});

test("a ticket is closed with a resolution, is locked then, and can be opened again", async (t) => {
  const { change, move, read, refused } = await open(t);
  const { body: before } = await read();
  await refused(() => move(ana, `${toms}/close`, '"1"'), 422, {
    ...{ title: "These fields need a value: resolution.", code: "input.invalid", fields: ["resolution"] },
  });
  const closed = await move(ana, `${toms}/close`, '"1"', { resolution: "A new bulb" });
  assert.deepEqual(
    [closed.status, closed.headers, closed.body],
    [200, { ...json, etag: '"2"' }, { id: toms, version: 2, status: "closed" }],
  );
  const after = { ...before, version: 2, status: "closed", resolution: "A new bulb" };
  assert.deepEqual((await read()).body, after);
  await refused(() => change(ana, toms, '"2"', { priority: "low" }), 409, locked);
  await refused(() => move(ana, `${toms}/close`, '"2"', { resolution: "Again" }), 409, locked);

  // Tom opened it, so he may open it again. It keeps its resolution, and can be closed without another one.
  const reopened = await move(tom, `${toms}/reopen`, '"2"');
  assert.deepEqual([reopened.status, reopened.body], [200, { id: toms, version: 3, status: "open" }]);
  await refused(() => move(tom, `${toms}/reopen`, '"3"'), 409, {
    ...{ title: "This is possible only in the state waiting or closed.", code: "state.not_allowed" },
  });
  assert.equal((await move(ana, `${toms}/close`, '"3"')).body.version, 4);
  assert.deepEqual((await read()).body, { ...after, version: 4 });
});

test("(S) a required field cannot be emptied", async (t) => {
  const { change, refused } = await open(t);
  const { body } = await change(ana, toms, '"1"', { subject: null });
  assert.equal(body.code, "input.invalid");
  await refused(() => change(ana, toms, '"1"', { subject: null }), 422, {
    ...{ title: "The input does not fit the action.", code: "input.invalid", fields: ["subject"] },
    faults: [{ field: "subject", expected: "a value that is not null" }],
  });
});

test("(S) Tom changes nothing, and learns nothing of the ticket of somebody else", async (t) => {
  const { anas, change, move, refused } = await open(t);
  for (const id of [toms, anas, nobodys]) {
    await refused(() => change(tom, id, '"1"', { priority: "low" }), 403, denied);
  }
  for (const id of [anas, nobodys]) {
    for (const seen of ['"1"', '"9"', undefined]) {
      await refused(() => move(tom, `${id}/reopen`, seen), 404, notThere);
    }
  }
});
