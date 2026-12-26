// The history of a record over REST in a started app, for people and tokens of two companies.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, started, tom } from "../support/app-with-rest.ts";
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

const collection = (name: string, fields: readonly object[]) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: fields.map((one) => ({ personal: false, ...one })),
});
const link = (name: string, target: string) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target, onDelete: "unlink" },
});
const files = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
    settings: { rest: { off: ["author.read"] } },
  },
  "schema/author.json": collection("author", [{ id: "fld_name", name: "name", type: "string" }]),
  "schema/article.json": collection("article", [
    { id: "fld_text", name: "text", type: "string" },
    { id: "fld_stage", name: "stage", type: "string" },
    ...[link("author", "author"), link("follows", "article")],
  ]),
  "features/articles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["article", "author"].flatMap((name) => ["create", "read", "update", "delete"].map((word) => name + "." + word));
    export const editor = defineRole("editor", { grants: all.map((right) => allow(right)) });
    export const visitor = defineRole("visitor", { grants: [allow("article.read", {
      where: ({ record }) => record.stage.eq("public") })] });`,
};

test("(S) over REST, a draft stays hidden, a wrong number says nothing, and a closed collection shows no ID", async (t) => {
  const { database, workspace, send } = await started(t, undefined, {}, files);
  for (const [user, role] of [
    [ana, "editor"],
    [tom, "visitor"],
  ] as const) {
    await addMember(database, workspace, { user, roles: [role], known: ["editor", "visitor"] });
  }
  const make = async (path: string, body: object): Promise<string> =>
    (await send("POST", `/api/v1/${path}`, { as: ana, body })).json.id;
  const author = await make("authors", { name: "Kim" });
  const first = await make("articles", { text: "first", stage: "draft" });
  const article = await make("articles", { text: "marked", stage: "draft", author, follows: first });
  const change = (id: string, version: number, body: object) =>
    send("PATCH", `/api/v1/articles/${id}`, { as: ana, body, headers: { "if-match": `"${version}"` } });
  await change(article, 1, { text: "clean", stage: "public", author: null });
  const past = (id: string, as = ana, query = "") => send("GET", `/api/v1/articles/${id}/.history${query}`, { as });

  const whole = await past(article);
  assert.doesNotMatch(whole.body, new RegExp(author, "u"));
  assert.deepEqual(
    whole.json.entries.map(({ fields }: { fields: object[] }) => fields),
    [
      [
        { field: "text", old: "marked", new: "clean" },
        { field: "stage", old: "draft", new: "public" },
        { field: "author", old: { unavailable: true }, new: null },
      ],
      [
        { field: "text", old: null, new: "marked" },
        { field: "stage", old: null, new: "draft" },
        { field: "author", old: null, new: { unavailable: true } },
        { field: "follows", old: null, new: first },
      ],
    ],
  );
  const { headers, json } = await past(article, ana, "?limit=1");
  assert.equal(headers["link"], `</api/v1/articles/${article}/.history?limit=1&before=2>; rel="next"`);
  assert.deepEqual(json.entries, whole.json.entries.slice(0, 1));

  // Tom may read the one that is public, and not what it was. The other one is not there for him.
  const denied = await past(article, tom);
  assert.deepEqual(codeOf(denied), [403, "access.denied"]);
  assert.doesNotMatch(denied.body, /marked|draft/u);
  assert.deepEqual(codeOf(await past(first, tom)), [404, "data.not_found"]);
  for (const id of [article, first, author]) {
    const wrong = await past(id, tom, "?limit=101");
    assert.deepEqual([...codeOf(wrong), wrong.json.fields], [400, "request.invalid", ["limit"]]);
  }
  assert.equal(
    (await send("DELETE", `/api/v1/articles/${first}`, { as: ana, headers: { "if-match": '"1"' } })).status,
    200,
  );
  // Its past is still there for her, and the record itself is not.
  const deleted = await past(first);
  assert.deepEqual(
    [deleted.status, deleted.json.entries.map(({ kind }: { kind: string }) => kind)],
    [200, ["delete", "create"]],
  );
  assert.deepEqual(codeOf(await send("GET", `/api/v1/articles/${first}`, { as: ana })), [404, "data.not_found"]);
  assert.deepEqual(codeOf(await past(first, tom)), [404, "data.not_found"]);
  assert.deepEqual(codeOf(await send("GET", `/api/v1/authors/${author}/.history`, { as: ana })), [
    404,
    "request.unknown_address",
  ]);
});
