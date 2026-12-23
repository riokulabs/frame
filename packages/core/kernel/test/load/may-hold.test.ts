import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { failed, read, wrong } from "../support/config-problems.ts";

const withMayHold = (value: unknown) => read(JSON.stringify({ app: "a", plugins: [], mayHold: value }));

test("S-021.5 the configuration says what each plugin may hold back, also one that is not enabled", () => {
  const mayHold = { "@example/csat": ["ticket", "core.member"], b: [] };
  assert.deepEqual(withMayHold(mayHold), { ok: true, config: { app: "a", plugins: [], mayHold } });
});

test("RFC 13 rule 90: mayHold has the form of mayWrite, and each wrong one is named with its place", () => {
  const cases: [value: unknown, problem: LoadProblem][] = [
    [
      ["ticket"],
      wrong(
        "mayHold",
        "An object with the collections whose records each plugin may hold back belongs here. This is a list.",
        'write an object, such as { "mail-a": ["ticket"] }.',
      ),
    ],
    [
      { b: "ticket" },
      wrong(
        'mayHold["b"]',
        "A list of the names of collections belongs here. This is a text.",
        'write a list, such as ["ticket"].',
      ),
    ],
    [
      { b: [5] },
      wrong(
        'mayHold["b"][0]',
        "The name of a collection belongs here. This is a number.",
        'write the name of a collection whose records this plugin may hold back, such as "ticket".',
      ),
    ],
    [
      { b: ["ticket", "ticket"] },
      wrong('mayHold["b"][1]', "The same name stands in this list already.", "take it out."),
    ],
    [
      { "../x": ["ticket"] },
      wrong(
        'mayHold["../x"]',
        '"../x" cannot be the name of a package.',
        'write the name under which the package is installed, such as "mail-a". Paths, addresses and modules of Node.js are none.',
      ),
    ],
  ];
  for (const [value, problem] of cases) {
    assert.deepEqual(withMayHold(value), failed(problem));
  }
});
