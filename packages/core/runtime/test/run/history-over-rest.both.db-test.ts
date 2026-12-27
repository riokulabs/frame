// The history of a record over REST in a started app, for people and tokens of two companies.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf } from "../support/app-with-rest.ts";
import { twoCompanies } from "./support/two-companies.ts";

test("(S) people and tokens read the history page by page in their own company, and nothing of another one", async (t) => {
  const { ask, signIn, tokenFor, projects, companies } = await twoCompanies(t);
  const cookie = await signIn("ana");
  const token = await tokenFor("acme");
  const made = await ask("/w/acme/api/v1/projects", { token, body: { name: "P6", amount: 6 } });
  const at = `/w/acme/api/v1/projects/${made.json.id}/.history`;
  const { status, json, body } = await ask(at, { cookie });
  assert.equal(status, 200, body);
  const [entry] = json.entries;
  // Which scope and which secret the token had is not said.
  assert.deepEqual(Object.keys(entry.by), ["kind", "token", "member"]);
  assert.deepEqual(entry.fields, [
    { field: "name", old: null, new: "P6" },
    { field: "amount", old: null, new: 6 },
  ]);
  assert.deepEqual([entry.action, entry.kind, json.more], ["project.create", "create", false]);

  const mayOnlyRead = await tokenFor("acme", "read");
  assert.equal((await ask(at, { token: mayOnlyRead })).body, body);
  assert.deepEqual(codeOf(await ask(at)), [401, "auth.required"]);

  // Ben made both tokens. One of them asks as he does, and Ana does not hear that he has any.
  const ofBen = `/w/acme/api/v1/core/members/${entry.by.member}/.history`;
  const [own, others] = [await ask(ofBen, { token: mayOnlyRead }), await ask(ofBen, { cookie })];
  assert.deepEqual(
    [own.status, own.json?.entries.length, others.status, others.json?.entries.length],
    [200, 3, 200, 1],
  );
  const [{ fields: given }] = own.json.entries;
  assert.deepEqual(
    [given.length, given[0].field, Object.keys(given[0].new[0]).sort()],
    [1, "core.tokens", ["id", "name"]],
  );
  assert.doesNotMatch(others.body, /token/u);

  // The same answer for a project of another company, for one that nobody has, and for what is no ID.
  const unknown = [projects.birch[0], "019b0000-0000-7000-8000-000000000009", "none"];
  const answers = await Promise.all(unknown.map((id) => ask(`/w/acme/api/v1/projects/${id}/.history`, { cookie })));
  for (const one of answers) {
    const { request, ...told } = one.json;
    const { request: _, ...first } = answers[0]?.json ?? {};
    assert.deepEqual([one.status, told], [404, first]);
    assert.equal(told.code, "data.not_found");
  }
  assert.ok(companies.acme);
});
