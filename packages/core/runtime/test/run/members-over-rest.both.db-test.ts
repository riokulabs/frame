// The members of a workspace over REST, to choose one (RFC 50 rules 14 to 17).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { test } from "node:test";
import { ana, codeOf, joined, kim, started, stranger, tom } from "../support/app-with-rest.ts";

const members = "/api/v1/core/members";
interface Shown {
  readonly id: string;
  readonly name: string | null;
}
const byName = ({ json }: { readonly json: { readonly records: readonly Shown[] } }) =>
  json.records.map(({ name }) => String(name)).sort();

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
