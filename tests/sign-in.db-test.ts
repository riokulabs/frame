// Who gets into the help desk of tests/support/first-start with the provider of accounts that an app really uses, Better
// Auth (S-033.4, RFC 45). Only what the page itself does not show: tests/first-start.db-test.ts follows that.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { openDirectory } from "@unpublished/database";
import { setup, startedDesk, visitor } from "./support/started-desk.ts";

const refusal = ({ status, json }: { readonly status: number; readonly json: { readonly code?: string } }) => [
  status,
  json.code,
];

test("(S) S-033.4: a ticket has its author, and nobody signed out, with a wrong password or from another website adds one", async (t) => {
  const { url, shown, database, name } = await startedDesk(t);
  const link = await shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u);
  const own = { Origin: url };
  const ben = await visitor(url, link);
  await ben.ask("/.auth/sign-up", { address: "ben@example.com" });
  const code = await shown(/Your code: (\S+)/u);
  const { data } = (await ben.ask("/.auth/finish", { link: code, password: "the password of Ben" })).json;
  const directory = await openDirectory({ ...setup, name });
  const [{ id: workspace } = assert.fail()] = await directory.list().finally(directory.close);
  const member = await addMember(database, workspace, { user: data.user, roles: ["agent"], known: ["agent"] });
  const { json: mia } = await ben.ask("/api/v1/customers", { name: "Mia", email: "mia@example.com" }, own);
  const ticket = { subject: "The door does not close", requester: mia.id };
  const { json: opened } = await ben.ask("/api/v1/tickets", ticket, own);
  const { json: read } = await ben.ask(`/api/v1/tickets/${opened.id}`);
  assert.deepEqual([read.subject, read.createdBy], ["The door does not close", member]);

  // With the cookies of Ben, but no `Origin`. And from the page of somebody else, which in development is a stranger's
  // request (RFC 31 rule 17), so it does not even hear why.
  assert.deepEqual(refusal(await ben.ask("/api/v1/tickets", ticket)), [403, "auth.cross_site"]);
  const foreign = await ben.ask("/api/v1/tickets", ticket, { Origin: "https://evil.example.com" });
  assert.deepEqual([foreign.status, foreign.text], [200, "ready"]);

  // Whoever has the link and nothing else, and what a wrong password gives them.
  const other = await visitor(url, link);
  const signedOut = [401, "auth.required"];
  assert.deepEqual(refusal(await other.ask("/api/v1/tickets")), signedOut);
  const wrong = { address: "ben@example.com", password: "the password of Tom" };
  assert.deepEqual(refusal(await other.ask("/.auth/sign-in", wrong)), [401, "auth.failed"]);
  assert.deepEqual(refusal(await other.ask("/api/v1/tickets", ticket, own)), signedOut);
  const right = { ...wrong, password: "the password of Ben" };
  assert.equal((await other.ask("/.auth/sign-in", right)).status, 200);

  const { json: list } = await other.ask("/api/v1/tickets");
  assert.deepEqual(list.records, [read]);
});
