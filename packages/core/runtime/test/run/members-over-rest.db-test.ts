// The members of a workspace over REST, to choose one (RFC 50 rules 14 to 17).
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { test } from "node:test";
import { ana, codeOf, joined, kim, known, started, stranger, tom } from "../support/app-with-rest.ts";

const members = "/api/v1/core/members";
interface Shown {
  readonly id: string;
  readonly name: string | null;
}
const byName = ({ json }: { readonly json: { readonly records: readonly Shown[] } }) =>
  json.records.map(({ name }) => String(name)).sort();

test("a member lists all members, also one without a name and one who is not active, and reads one of them", async (t) => {
  const { send, workspace, database } = await started(t);
  const anaId = await joined(database, workspace, ana, "lead", "Ana Müller");
  const tomId = await joined(database, workspace, tom, "agent");
  const kimId = await joined(database, workspace, kim, "agent", "Kim");
  await database.transaction(workspace, ({ build, run }) =>
    run(
      build
        .updateTable("sys_member")
        .set({ state: "inactive" })
        .where("workspace_id", "=", workspace)
        .where("id", "=", kimId),
    ),
  );

  const list = await send("GET", members, { as: ana });
  assert.equal(list.status, 200);
  const shown = new Map<string, Record<string, unknown>>(list.json.records.map((one: Shown) => [one.id, one]));
  assert.deepEqual([...shown.keys()].sort(), [anaId, tomId, kimId].sort());
  const names = ["createdAt", "createdBy", "id", "name", "updatedAt", "updatedBy", "version"];
  for (const [id, name] of [
    [anaId, "Ana Müller"],
    [tomId, null],
    [kimId, "Kim"],
  ] as const) {
    assert.deepEqual([Object.keys(shown.get(id) ?? {}).sort(), shown.get(id)?.["name"]], [names, name]);
    const one = await send("GET", `${members}/${id}`, { as: ana });
    assert.deepEqual([one.status, one.headers["etag"], one.json], [200, '"1"', shown.get(id)]);
  }
});

test("(S) whoever types a name finds it in a document and only in their own workspace, and never in an address", async (t) => {
  const { send, workspace, database } = await started(t);
  await joined(database, workspace, ana, "lead", "Ana Müller");
  await joined(database, workspace, tom, "agent", "Tom");
  const elsewhere = await joined(database, randomUUIDv7(), kim, "lead", "Kim Müller");

  const body = { where: { field: "name", op: "contains", value: "Müll" } };
  assert.deepEqual(byName(await send("POST", `${members}/.query`, { as: ana, body })), ["Ana Müller"]);
  assert.deepEqual(byName(await send("QUERY", members, { as: ana, body })), ["Ana Müller"]);
  assert.deepEqual(byName(await send("GET", members, { as: ana })), ["Ana Müller", "Tom"]);
  const inAddress = await send("GET", `${members}?filter[name]=Tom`, { as: ana });
  assert.deepEqual(codeOf(inAddress), [400, "request.invalid"]);

  // One of another workspace and one that is nowhere: the same answer, but for its number.
  const answers = await Promise.all(
    [elsewhere, randomUUIDv7()].map((id) => send("GET", `${members}/${id}`, { as: ana })),
  );
  const [there, nowhere] = answers.map(({ status, json: { request: _, ...rest } }) => ({ status, ...rest }));
  assert.deepEqual([there?.status, there?.["code"]], [404, "data.not_found"]);
  assert.deepEqual(there, nowhere);
});

test("(S) without the right, without a membership and without a sign-in: as for a collection of the app", async (t) => {
  const { send, link, workspace, database } = await started(t);
  const anaId = await joined(database, workspace, ana, "agent", "Ana");
  await joined(database, workspace, tom, "lead", "Tom");
  // Ana may read tickets and no members, and Tom the other way round.
  for (const [as, path] of [
    [ana, members],
    [ana, `${members}/${anaId}`],
    [tom, "/api/v1/tickets"],
    [tom, `/api/v1/tickets/${randomUUIDv7()}`],
  ] as const) {
    assert.deepEqual(codeOf(await send("GET", path, { as })), [403, "access.denied"], path);
  }
  assert.deepEqual(codeOf(await send("GET", members, { as: stranger })), [404, "workspace.not_found"]);
  assert.deepEqual(codeOf(await send("GET", members, { headers: await link() })), [401, "auth.required"]);
});

test("nobody makes or deletes a member, nothing else of the core has an address, and off takes this one away", async (t) => {
  const { send, workspace, database } = await started(t);
  const id = await joined(database, workspace, ana, "lead", "Ana");
  for (const [method, path, allow] of [
    ["POST", members, "GET, HEAD, QUERY"],
    ["DELETE", `${members}/${id}`, "PATCH, GET, HEAD"],
    ["GET", `${members}/.query`, "POST"],
  ] as const) {
    const answer = await send(method, path, { as: ana });
    assert.deepEqual([...codeOf(answer), answer.headers["allow"]], [405, "request.wrong_method", allow], path);
  }
  for (const path of ["/api/v1/members", "/api/v1/core", "/api/v1/core/workspaces", "/api/v1/core/roles"]) {
    assert.deepEqual(codeOf(await send("GET", path, { as: ana })), [404, "request.unknown_address"], path);
  }

  const config = {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "spy"] },
    settings: { rest: { off: ["core.member.read"] } },
  };
  const closed = await started(t, known, {}, { "app.config.json": config });
  const there = await joined(closed.database, closed.workspace, ana, "lead", "Ana");
  for (const path of [members, `${members}/${there}/.history`]) {
    assert.deepEqual(codeOf(await closed.send("GET", path, { as: ana })), [404, "request.unknown_address"], path);
  }
});
