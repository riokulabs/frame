// No message about a hook shows a secret, also none of which only the beginning would be left (RFC 11 rule 44).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { checkHooks, orderHooks } from "../../src/run/hook-order.ts";
import { model } from "../fixtures/helpdesk-model.ts";
import { least } from "../support/good-catalog.ts";

const made = makeCatalog(model, [{ owner: "app", definitions: [{ ...least, name: "ticket.reply" }] }]);
assert.ok(made.ok);
const { actions } = made;
const good = { on: "ticket.reply", at: "before", run: async () => {} };
const change = { ...good, id: "app.a", on: "ticket.status", at: "change" };
const worldOf = (secret: string, hooks: readonly unknown[]) => ({
  ...{ model, actions, plugins: ["csat"], holdsSecret: (text: string) => text.includes(secret) },
  hooks: hooks.map((hook) => ({ owner: "app", place: "hooks/a.ts", hook })),
});
function problemsOf(secret: string, hooks: readonly unknown[]) {
  const outcome = orderHooks(worldOf(secret, hooks));
  return outcome.ok ? [] : outcome.problems;
}
const leftOut = (where: string) => ({
  code: "action.invalid_hook",
  message: "The text of the problem is left out, because it contains a secret.",
  where: [where],
  fix: "take the secret out of this definition. Then the problem is shown.",
});

const secrets = {
  short: "hunter2",
  "of two lines": "first line\nsecond line",
  long: `key-${"0123456789".repeat(300)}`,
};
for (const [kind, secret] of Object.entries(secrets)) {
  test(`S-057.4 a secret, here a ${kind} one, is in no problem of a hook, whichever entry has it`, () => {
    const text = `Say ${secret}!`;
    const cases: Readonly<Record<string, object>> = {
      on: { ...good, id: "app.a", on: text },
      "on, as something of a collection": { ...good, id: "app.a", on: `ticket.${secret}` },
      before: { ...good, id: "app.a", before: [text] },
      after: { ...good, id: "app.a", after: [text] },
      writes: { ...change, writes: [text] },
      calls: { ...change, calls: [text] },
      emits: { ...change, emits: [text] },
      runsAs: { ...change, runsAs: `a.${secret}` },
      "an unknown entry": { ...good, id: "app.a", [text]: 1 },
    };
    for (const [what, hook] of Object.entries(cases)) {
      assert.deepEqual(problemsOf(secret, [hook]), [leftOut("hooks/a.ts: app.a")], what);
    }
    assert.deepEqual(problemsOf(secret, [{ ...good, id: text }]), [leftOut("hooks/a.ts: hooks[0]")]);
  });
}

test("S-057.4 an ID that is a secret is in no message about several hooks, and the others are named", () => {
  const secret = { ...good, id: "app.hunter2" };
  assert.deepEqual(problemsOf("hunter2", [secret, secret]), [
    {
      code: "action.invalid_hook",
      message: "More than one hook has the same ID. It contains a secret, so it is not shown.",
      where: ["hooks/a.ts: hooks[0]: id", "hooks/a.ts: hooks[1]: id"],
      fix: "give each hook an ID of its own, without the secret.",
    },
  ]);
  const circle = [
    { ...secret, after: ["app.a"] },
    { ...good, id: "app.a", after: ["app.hunter2"] },
  ];
  assert.deepEqual(
    problemsOf("hunter2", circle).map(({ message, where }) => [message, ...where]),
    [
      [
        "These hooks wait for each other, before ticket.reply: app.a, hooks/a.ts: hooks[0], app.a.",
        ...["hooks/a.ts: app.a", "hooks/a.ts: hooks[0]"],
      ],
    ],
  );
  const named = { ...good, id: "app.b", on: "ticket.nothing" };
  assert.deepEqual(
    problemsOf("hunter2", [{ ...secret, on: "ticket.nothing" }, named]).map(({ where }) => where),
    [["hooks/a.ts: hooks[0]"], ["hooks/a.ts: app.b: on"]],
  );
});

test("S-057.4 what a hook is on is left out of a circle if it is a secret", () => {
  const circle = [
    { ...good, id: "app.a", after: ["app.b"] },
    { ...good, id: "app.b", after: ["app.a"] },
  ];
  assert.deepEqual(
    problemsOf("reply", circle).map(({ message }) => message),
    ["These hooks wait for each other: app.a, app.b, app.a."],
  );
});

test("S-057.4 a hook that rests or would have to run is named by its place if its ID is a secret", () => {
  const rests = { ...good, id: "app.hunter2", on: "crm.deal.close" };
  const restingOf = (secret: string) => {
    const outcome = checkHooks(worldOf(secret, [rests]));
    return outcome.ok && outcome.resting;
  };
  assert.deepEqual(restingOf("hunter2"), [{ id: "hooks/a.ts: hooks[0]", on: "crm.deal.close" }]);
  assert.deepEqual(restingOf("deal"), [{ id: "app.hunter2" }]);
  const runs = checkHooks(worldOf("hunter2", [{ ...good, at: "inside", id: "app.hunter2" }]));
  assert.deepEqual(runs.ok ? [] : runs.problems, [
    {
      code: "action.invalid_hook",
      message: 'hooks/a.ts: hooks[0] would have to run, and the framework cannot run a hook with "at": "inside" yet.',
      where: ["hooks/a.ts: hooks[0]"],
      fix: "take the hook out until it can.",
    },
  ]);
});
