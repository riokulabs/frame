// No problem of a definition shows a secret, also none of which only the beginning would be left (RFC 11 rule 44).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { model } from "../fixtures/helpdesk-model.ts";
import { least } from "../support/good-catalog.ts";

const secrets = {
  short: "hunter2",
  "of two lines": "first line\nsecond line",
  long: `key-${"0123456789".repeat(300)}`,
};
const problemsOf = (secret: string, definitions: readonly unknown[], exports = definitions.map(() => "one")) => {
  const author = { owner: "app", definitions, exports, places: definitions.map(() => "actions/a.ts") };
  const outcome = makeCatalog(model, [author], (text) => text.includes(secret));
  return outcome.ok ? [] : outcome.problems;
};

for (const [kind, secret] of Object.entries(secrets)) {
  test(`S-057.4 a secret, here a ${kind} one, is in no problem of a definition`, () => {
    const cases: Readonly<Record<string, object>> = {
      "its name": { ...least, name: secret },
      "a name with a collection that is not there": { ...least, name: `${secret}.send` },
      "an entry that means nothing": { ...least, [secret]: 1 },
      "a name in writes, after a value that JSON cannot write": { ...least, summary: 1n, writes: [secret] },
      "a name in calls": { ...least, calls: ["ticket.close", secret] },
      "the name of a field": { ...least, input: { [secret]: 1 } },
      "a symbol": { ...least, summary: "", [Symbol(secret)]: 1 },
    };
    for (const [what, definition] of Object.entries(cases)) {
      const problems = problemsOf(secret, [{ ...least, name: "ticket.other" }, definition]);
      assert.deepEqual(
        problems.map(({ actions, message, where, fix }) => ({ actions, message, where, fix })),
        [
          {
            actions: [],
            message: "The text of the problem is left out, because it contains a secret.",
            where: ["actions/a.ts: actions[1]"],
            fix: "take the secret out of this definition. Then the problem is shown.",
          },
        ],
        what,
      );
    }
    for (const definition of [7, { ...least, name: "ticket.sign-up" }]) {
      const problems = problemsOf(secret, [definition], [secret]);
      assert.deepEqual(
        problems.map(({ where, message }) => [where, message]),
        [[["actions/a.ts: actions[0]"], "The text of the problem is left out, because it contains a secret."]],
      );
    }
  });
}

test("S-057.4 a secret in one definition is not in the problems of the others, and these stay as they are", () => {
  const definitions = [
    { ...least, name: "ticket.hunter2" },
    { ...least, name: "ticket.a", calls: ["ticket.b"] },
    { ...least, name: "ticket.c", summary: "" },
  ];
  const problems = problemsOf("hunter2", definitions);
  assert.deepEqual(
    problems.map(({ where }) => where),
    [["actions/a.ts: ticket.a: calls[0]"], ["actions/a.ts: ticket.c: summary"]],
  );
  assert.ok(!JSON.stringify(problems).includes("hunter2"));
});
