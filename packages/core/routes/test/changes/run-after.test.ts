// What `after` gets, and what becomes of what it returns.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type EdgeAnswer, html, noServices, redirect, reply } from "@unpublished/contracts";
import { extendAnswer } from "@unpublished/routes";

const parts = [{ word: "projects" }, { placeholder: "id" }];
const given: EdgeAnswer = {
  status: 200,
  route: "/projects/{id}",
  body: '{"name":"Harbor"}',
  headers: { "Content-Type": "application/json", ETag: '"7"' },
};
const run = {
  path: ["projects", "7"],
  collections: [],
  read: () => assert.fail(),
  services: noServices,
  life: { isOver: false, heldForGood: () => assert.fail(), askedLate: () => assert.fail() },
  query: [
    ["a", "1"],
    ["b", "2"],
    ["b", "3"],
  ] as const,
};
const added = (after: (input: object) => unknown, answer = given) =>
  extendAnswer({ name: "GET /projects/:id", file: "routes/a.ts", parts, after }, answer, run);

test("what after returns takes the place of the value alone, and reply changes what it names", async () => {
  let input: object = {};
  const etag = '"7"';
  const json = "application/json";
  const others = { route: "/projects/{id}" };
  const kept = { ...others, status: 200, headers: { "content-type": json, etag } };
  assert.equal(
    await added((got) => {
      input = got;
    }),
    given,
  );
  const { params, query, answer } = input as Record<string, unknown>;
  assert.deepEqual(
    { params, query, answer },
    { params: { id: "7" }, query: { a: "1", b: ["2", "3"] }, answer: { name: "Harbor" } },
  );
  const cases: readonly (readonly [unknown, EdgeAnswer])[] = [
    [{ page: "/7" }, { ...kept, body: '{"page":"/7"}' }],
    [null, { ...kept, body: "null" }],
    [reply({ a: 1 }, { status: 404 }), { ...kept, status: 404, body: '{"a":1}' }],
    [
      reply(undefined, { headers: { "X-Page": "7" } }),
      { ...kept, headers: { ...kept.headers, "x-page": "7" }, body: '{"name":"Harbor"}' },
    ],
    [reply(undefined, { status: 204 }), { ...kept, status: 204 }],
  ];
  for (const [value, expected] of cases) {
    assert.deepEqual(await added(() => value), expected);
  }
  const page = await added(() => html`<p>`);
  assert.deepEqual([page.headers?.["content-type"], page.body], ["text/html; charset=utf-8", "<p>"]);
  // The value of the plugin can hold what somebody has written, so as a page it runs no script.
  const asPage = await added(() => reply(undefined, { headers: { "Content-Type": "text/html" } }));
  assert.match(String(asPage.headers?.["content-security-policy"]), /script-src 'none'/u);
  const withLetters = { ...given, headers: { "content-type": "application/json; charset=utf-8" } };
  assert.equal((await added((got) => ("answer" in got ? got.answer : undefined), withLetters)).body, given.body);
  // Without JSON there is no value.
  await added((got) => assert.equal("answer" in got && got.answer, undefined), { status: 200, body: "text" });
  for (const whole of [redirect("/"), new Response("")]) {
    await assert.rejects(
      added(() => whole),
      /returned a whole answer from after/u,
    );
  }
});
