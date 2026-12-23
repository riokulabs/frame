// What a newcomer is told about each mistake in a hook (RFC 23 rules 3, 16, 17 and 52). Whoever does what the text says
// has no problem left.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Author, makeCatalog } from "@unpublished/actions";
import { defineAction, defineHook } from "@unpublished/contracts";
import { orderHooks } from "../../src/run/hook-order.ts";
import { model, modelOf } from "../fixtures/helpdesk-model.ts";
import { counts, least, trapped } from "../support/good-catalog.ts";

const catalogOf = (...definitions: object[]) => {
  const made = makeCatalog(model, [{ owner: "app", definitions }]);
  assert.ok(made.ok, JSON.stringify(made));
  return made.actions;
};
const actions = catalogOf({ ...least, name: "ticket.reply" });
type Told = readonly [where: string, message: string, fix: string];
const toldOf = (outcome: {
  ok: boolean;
  problems?: readonly { where: readonly string[]; message: string; fix: string }[];
}) => (outcome.problems ?? []).map(({ where, message, fix }): Told => [where.join(" + "), message, fix]);

const fileOf = (owner: string) => (owner === "app" ? { place: "hooks/guard.ts" } : { package: "@kite/legal" });
const told = (hook: unknown, owner = "app", world: object = {}) =>
  toldOf(
    orderHooks({ model, actions, plugins: ["csat", "legal"], hooks: [{ owner, hook, ...fileOf(owner) }], ...world }),
  );

/** As somebody writes it who forgets the ID. TypeScript refuses that, and Node.js does not. */
const withoutId = defineHook as unknown as (code: object) => unknown;
const run = async () => {};
const good = { id: "app.guard", on: "ticket.close", at: "before", run };
const change = { ...good, on: "ticket.priority", at: "change" };
const at = (place: string) => `hooks/guard.ts: app.guard: ${place}`;
const idFix = 'write app, a dot and a word of lowercase letters, digits and hyphens, such as "app.guard".';

/** Each with its one problem, and with the same hook after somebody did what the fix says. */
const cases: Readonly<Record<string, readonly [wrong: unknown, told: Told, repaired: unknown]>> = {
  "T1, a word alone": [
    { ...good, id: "guard" },
    ["hooks/guard.ts: hooks[0]: id", 'id is "guard", and this hook cannot have that ID.', idFix],
    good,
  ],
  "T1, the key of a plugin": [
    { ...good, id: "legal.guard" },
    ["hooks/guard.ts: hooks[0]: id", 'id is "legal.guard", and this hook cannot have that ID.', idFix],
    good,
  ],
  T2: [
    withoutId(good),
    [
      "hooks/guard.ts: hooks[0]: id",
      "id is missing.",
      'write it first, before the object: defineHook("app.guard", { ... }).',
    ],
    defineHook("app.guard", { on: "ticket.close", at: "before", run }),
  ],
  "T4, a wrong collection": [
    { ...good, on: "tikcet.close" },
    [at("on"), "on is tikcet.close, and the app has no such action.", "write one of these: ticket.close."],
    good,
  ],
  "T4, no collection": [
    { ...good, on: "close" },
    [at("on"), "on is close, and the app has no such action.", "write one of these: ticket.close."],
    good,
  ],
  "T4, a field without a collection": [
    { ...change, on: "priority" },
    [at("on"), "on is priority, and the app has no such field.", "write one of these: ticket.priority."],
    change,
  ],
  "T5, a field with before": [
    { ...good, on: "ticket.priority" },
    [at("on"), "on is ticket.priority, and that is a field.", 'write "change" as "at", or name an action in "on".'],
    change,
  ],
  "T5, an action with change": [
    { ...change, on: "ticket.close" },
    [
      at("on"),
      "on is ticket.close, and that is an action.",
      'write "before" or "inside" as "at", or name a field in "on".',
    ],
    good,
  ],
  "T6, actions": [
    { ...good, on: ["ticket.close", "ticket.reply"] },
    [at("on"), "on is a list.", "write one name, and a hook for each action."],
    good,
  ],
  "T6, fields": [
    { ...change, on: ["ticket.priority", "ticket.title"] },
    [at("on"), "on is a list.", "write one name, and a hook for each field."],
    change,
  ],
  T7: [
    { ...good, at: "after" },
    [
      at("at"),
      'at is "after", and no hook runs then.',
      'write "before", "inside" or "change". What runs after an action is a subscription, and no hook.',
    ],
    good,
  ],
  "T8, before": [
    { ...good, runsAs: "watcher" },
    [
      at("runsAs"),
      "runsAs cannot stand in a before hook.",
      "take it out: the hook has the rights of the action that it stands on.",
    ],
    good,
  ],
  "T8, inside": [
    { ...good, at: "inside", runsAs: "watcher" },
    [
      at("runsAs"),
      "runsAs cannot stand in an inside hook.",
      "take it out: the hook has the rights of the action that it stands on.",
    ],
    { ...good, at: "inside" },
  ],
  T9: [
    { ...change, writes: ["plan"] },
    [
      at("writes[0]"),
      "The hook says that it writes plan, which is global, but ticket belongs to a workspace.",
      "take it out.",
    ],
    { ...change, writes: [] },
  ],
  "T10, a list": [
    [good],
    [
      "hooks/guard.ts: hooks[0]",
      "The hook has a wrong form.",
      "write what defineHook gives, and export each hook by itself.",
    ],
    good,
  ],
  "T10, a function": [
    () => good,
    [
      "hooks/guard.ts: hooks[0]",
      "The hook has a wrong form.",
      "write what defineHook gives, and export each hook by itself.",
    ],
    good,
  ],
};
for (const [name, [wrong, expected, repaired]] of Object.entries(cases)) {
  test(`RFC 23 rule 17: one problem, and none when it is repaired: ${name}`, () => {
    assert.deepEqual(told(wrong), [expected]);
    assert.deepEqual(told(repaired), []);
  });
}

test("RFC 23 rule 17, T3: a hook among the actions and an action among the hooks are one problem each", () => {
  const action = defineAction("ticket.reply", least as never);
  const inHooks = "The hook has the form of an action.";
  assert.deepEqual(told(action), [["hooks/guard.ts: hooks[0]", inHooks, "move it to a file in actions/."]]);
  assert.deepEqual(told(action, "legal"), [
    ["legal (@kite/legal): hooks[0]", inHooks, 'put it in "actions" of the plugin.'],
  ]);
  const authors: readonly [Author, Told][] = [
    [
      { owner: "app", definitions: [good], places: ["actions/guard.ts"], exports: ["guard"] },
      ["actions/guard.ts: actions[0]", "The definition has the form of a hook.", "move it to a file in hooks/."],
    ],
    [
      { owner: "legal", package: "@kite/legal", definitions: [{ ...good, id: "legal.guard" }] },
      ["legal (@kite/legal): actions[0]", "The definition has the form of a hook.", 'put it in "hooks" of the plugin.'],
    ],
  ];
  for (const [author, expected] of authors) {
    assert.deepEqual(toldOf(makeCatalog(model, [author])), [expected]);
  }
  assert.ok(catalogOf(action));
});

test("RFC 23 rule 17: a second mistake is still told, in the same hook and in another one", () => {
  const hooks = [
    { owner: "app", place: "hooks/a.ts", hook: { ...good, on: "close", at: "before", optional: "yes" } },
    { owner: "app", place: "hooks/b.ts", hook: withoutId(good) },
    { owner: "app", place: "hooks/c.ts", hook: { ...good, id: "app.c", at: "after" } },
  ];
  assert.deepEqual(
    told(undefined, "app", { hooks }).map(([where]) => where),
    [
      "hooks/a.ts: app.guard: on",
      "hooks/a.ts: app.guard: optional",
      "hooks/b.ts: hooks[1]: id",
      "hooks/c.ts: app.c: at",
    ],
  );
  // With entries of its own beside the wrong ID, the hook has more to say than that the ID is missing.
  assert.deepEqual(
    told({ ...good, id: {}, on: 5 }).map(([where]) => where),
    ["hooks/guard.ts: hooks[0]: id", "hooks/guard.ts: hooks[0]: on"],
  );
});

test("RFC 23 rule 17: an unknown entry gets a list of those that can stand there, and of no others", () => {
  assert.deepEqual(told({ ...good, colour: "red" }), [
    [
      at("colour"),
      "colour is unknown.",
      "take it out, or write one of these: id, on, at, before, after, optional, run.",
    ],
  ]);
});

test("RFC 23 rule 17, T4: at most 20 names, and a sentence that is right when there is none", () => {
  const fixOf = (hook: object, world: object = {}) => told(hook, "app", world).map(([, , fix]) => fix);
  const many = catalogOf(...Array.from({ length: 25 }, (_, index) => ({ ...least, name: `ticket.a${index + 10}` })));
  const [fix = ""] = fixOf({ ...good, on: "ticket" }, { actions: many });
  assert.match(fix, /^write one of these: ticket\.a10, (ticket\.a\d\d, ){18}ticket\.a29 and \d+ more\.$/);
  assert.deepEqual(fixOf({ ...change, on: "tikcet.colour" }), [
    "write one of these: csat.survey, customer, message, plan, ticket. Then write a dot and a field of it.",
  ]);
  const empty = { model: modelOf([]), actions: { ...actions, catalog: [] } };
  assert.deepEqual(
    [good, change].flatMap((hook) => fixOf(hook, empty)),
    [
      "there is no action yet, so define one first, or take the hook out.",
      "there is no field yet, so define one first, or take the hook out.",
    ],
  );
});

test("RFC 38 rule 11, T4: no text proposes an action of the framework", () => {
  assert.ok(actions.catalog.some(({ name }) => name === "core.role.give"));
  const collections =
    "write one of these: csat.survey, customer, message, plan, ticket. Then write a dot and an action of it.";
  for (const on of ["give", "tikcet.give", "core.role", "core.role.gvie"]) {
    assert.deepEqual(told({ ...good, on }), [[at("on"), `on is ${on}, and the app has no such action.`, collections]]);
  }
  assert.deepEqual(told({ ...good, on: "core.role.give" }), [
    [at("on"), "on is core.role.give, and no hook takes part in an action of the framework.", "take the hook out."],
  ]);
});

test("RFC 8 rule 38, T1: an ID is shown safely and cut, and nothing in a hook runs", () => {
  const messageOf = (id: unknown) => told({ ...good, id }).map(([, message]) => message);
  assert.deepEqual(messageOf("a\n\u001b[31mb"), ['id is "a\\n\\u001b[31mb", and this hook cannot have that ID.']);
  const [long = ""] = messageOf("x".repeat(10_000));
  assert.ok(long.length < 300 && long.startsWith('id is "xxx'), long);
  assert.deepEqual(messageOf(trapped({}, "toJSON")), ["id has a wrong form."]);
  assert.deepEqual(messageOf([]), ["id has a wrong form."]);
  assert.equal(counts.reads, 0);
  // Of a plugin whose package has the name of its key, the place says the name once (T11).
  const { id: _, ...rest } = good;
  const own = { owner: "legal", package: "legal", hook: { ...rest, id: "legal.hold", on: ["ticket.close"] } };
  assert.deepEqual(told(undefined, "app", { hooks: [own] }), [
    ["legal: legal.hold: on", "on is a list.", "write one name, and a hook for each action."],
  ]);
});
