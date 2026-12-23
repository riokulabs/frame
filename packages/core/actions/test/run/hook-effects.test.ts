// What a hook may write, call and emit, and a definition that cannot be read (RFC 23 rule 52, RFC 14 rules 3 and 24).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { orderHooks } from "../../src/run/hook-order.ts";
import type { GivenHook } from "../../src/run/read-hook.ts";
import { collection, model as helpdesk } from "../fixtures/helpdesk-model.ts";
import { least, problemsOf } from "../support/good-catalog.ts";

const field = { owner: "csat", id: "fld_budget", name: "budget", type: "integer" } as const;
const budget = collection("csat.budget", [], { owner: "csat", scope: "global" });
const model = {
  ...helpdesk,
  collections: [
    ...helpdesk.collections.map((one) => (one.name === "plan" ? { ...one, fields: [...one.fields, field] } : one)),
    budget,
  ] as typeof helpdesk.collections,
};
const names = ["ticket.reply", "plan.raise", "csat.budget.spend"];
const made = makeCatalog(model, [
  { owner: "app", definitions: names.slice(0, 2).map((name) => ({ ...least, name })) },
  { owner: "csat", definitions: [{ ...least, name: "csat.budget.spend" }] },
]);
assert.ok(made.ok, JSON.stringify(made));
const { actions } = made;
const wrongIn = (hook: unknown, owner = "csat", place?: string, mayWrite: readonly string[] = ["ticket", "plan"]) => {
  const given: GivenHook = { owner, hook, mayWrite, ...(place === undefined ? {} : { place }) };
  const outcome = orderHooks({ model, actions, plugins: ["csat"], hooks: [given] });
  return outcome.ok ? [] : outcome.problems.map(({ message, where }) => [...where, message]);
};
const hook = (on: string, at: string, more: object) => ({ id: "csat.ask", on, at, run: async () => {}, ...more });

test("RFC 14 rule 24: a hook on something of a workspace touches nothing global, and the reverse", () => {
  const ofWorkspace = { writes: ["ticket", "csat.survey"], calls: ["ticket.reply"], emits: ["csat.survey.sent"] };
  const ofAll = { writes: ["plan", "csat.budget"], calls: ["plan.raise"], emits: ["csat.budget.spent"] };
  const cases = [
    { on: "ticket.reply", at: "inside", right: ofWorkspace, wrong: ofAll, own: "ticket" },
    { on: "ticket.status", at: "change", right: ofWorkspace, wrong: ofAll, own: "ticket" },
    { on: "plan.raise", at: "inside", right: ofAll, wrong: ofWorkspace, own: "plan" },
    { on: "plan.csat.budget", at: "change", right: ofAll, wrong: ofWorkspace, own: "plan" },
    { on: "csat.budget.spend", at: "inside", right: ofAll, wrong: ofWorkspace, own: "csat.budget" },
  ];
  for (const { on, at, right, wrong, own } of cases) {
    assert.deepEqual(wrongIn(hook(on, at, right)), [], on);
    const why =
      right === ofAll
        ? `which belongs to a workspace, but ${own} is global.`
        : `which is global, but ${own} belongs to a workspace.`;
    const says = (entry: string, verb: string, name: string) => [
      `csat: csat.ask: ${entry}`,
      `The definition says that it ${verb} ${name}, ${why}`,
    ];
    assert.deepEqual(
      wrongIn(hook(on, at, wrong)),
      [
        ...wrong.writes.map((name, index) => says(`writes[${index}]`, "writes", name)),
        ...wrong.calls.map((name) => says("calls[0]", "calls", name)),
        ...wrong.emits.map((name) => says("emits[0]", "emits", name)),
      ],
      on,
    );
  }
});

test("RFC 14 rule 24: the app has the same rule in its change hooks, and a proxy as a list hides nothing", () => {
  const given = { ...hook("ticket.status", "change", { writes: new Proxy(["plan"], {}) }), id: "app.ask" };
  assert.deepEqual(wrongIn(given, "app"), [
    [
      "app: app.ask: writes[0]",
      "The definition says that it writes plan, which is global, but ticket belongs to a workspace.",
    ],
  ]);
});

const throwing = () => {
  throw new Error("read");
};
/** Throws whatever is asked of it. */
const closed = (target: object) =>
  new Proxy(target, {
    ...{ get: throwing, has: throwing, ownKeys: throwing },
    ...{ getPrototypeOf: throwing, getOwnPropertyDescriptor: throwing },
  });

test("RFC 14 rule 3: a definition that throws when it is read is a mistake at its place, as is a part of one", () => {
  const { proxy: gone, revoke } = Proxy.revocable({}, {});
  revoke();
  for (const bad of [closed({}), gone, { ...least, input: closed({}) }, { ...least, writes: closed([]) }]) {
    assert.deepEqual(
      problemsOf(least, bad).map(({ code, message, where }) => [code, message, ...where]),
      [["action.invalid_definition", "The definition has a wrong form.", "app: actions[1]"]],
    );
  }
  const good = hook("ticket.reply", "inside", {});
  for (const bad of [closed({}), gone, { ...good, writes: closed([]) }]) {
    assert.deepEqual(wrongIn(bad), [["csat: hooks[0]", "The definition has a wrong form."]]);
  }
  assert.deepEqual(wrongIn(closed({}), "app", "hooks/a.ts"), [
    ["hooks/a.ts: hooks[0]", "The definition has a wrong form."],
  ]);
});

test("RFC 14 rule 26: a hook of a plugin writes and calls only what the app lets the plugin, and one of the app all", () => {
  const more = { writes: ["ticket.priority", "csat.survey"], calls: ["ticket.delete", "ticket.reply"] };
  const given = hook("ticket.status", "change", more);
  const why = (what: string) =>
    `The definition says that it ${what}, but the app does not let csat write ticket. ` +
    "If the app allows it, this plugin, also in later versions, could create, change and delete all records of ticket.";
  assert.deepEqual(wrongIn(given, "csat", undefined, ["customer"]), [
    ["csat: csat.ask: writes[0]", why("writes ticket.priority")],
    ["csat: csat.ask: calls[0]", why("calls ticket.delete, and that writes ticket")],
  ]);
  assert.deepEqual(wrongIn(given, "csat", undefined, ["ticket"]), []);
  assert.deepEqual(wrongIn({ ...given, id: "app.ask" }, "app", undefined, []), []);
});
