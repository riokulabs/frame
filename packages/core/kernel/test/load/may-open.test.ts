import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { failed, read, wrong } from "../support/config-problems.ts";

const withMayOpen = (value: unknown) => read(JSON.stringify({ app: "a", plugins: [], mayOpen: value }));

test("(S) mayOpen says for each address of a plugin what is allowed there, and each wrong form is named with its place", () => {
  const mayOpen = {
    "@example/survey": { "GET /a": { from: "anyone" }, "GET /b": { runsAs: true }, "POST /c": { from: "signed" } },
  };
  assert.deepEqual(withMayOpen(mayOpen), { ok: true, config: { app: "a", plugins: [], mayOpen } });
  const cases: [value: unknown, problem: LoadProblem][] = [
    [
      { b: ["GET /a"] },
      wrong(
        'mayOpen["b"]',
        "An object with addresses belongs here. This is a list.",
        'write an object, such as { "GET /surveys/:id": { "from": "anyone" } }.',
      ),
    ],
    [
      { b: { "GET /a": true } },
      wrong(
        'mayOpen["b"]["GET /a"]',
        "An object that says what is allowed there belongs here. This is true or false.",
        'write an object, such as { "from": "anyone" } or { "runsAs": true }.',
      ),
    ],
    [
      { b: { "GET /a": { from: "everybody" } } },
      wrong(
        'mayOpen["b"]["GET /a"]["from"]',
        '"anyone" or "signed" belongs here. This is another text.',
        "write one of them as the route has it, or take it out.",
      ),
    ],
    [
      { b: { "GET /a": { writes: ["ticket"] } } },
      wrong(
        'mayOpen["b"]["GET /a"]["writes"]',
        '"writes" says nothing here.',
        'take it out. The names are "from" and "runsAs".',
      ),
    ],
  ];
  for (const [value, problem] of cases) {
    assert.deepEqual(withMayOpen(value), failed(problem));
  }
});
