import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { choice, defineAction, flag, id, money, string, target, text } from "@unpublished/contracts";
import { field, ofTicket } from "../fixtures/helpdesk-catalog.ts";
import { collection, model, modelOf } from "../fixtures/helpdesk-model.ts";
import {
  assertRefused,
  catalogOf,
  counts,
  entryOf,
  goodCatalog,
  least,
  problemsOf,
  run,
  trapped,
} from "../support/good-catalog.ts";

const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: { message: id("message", { required: true }) },
  writes: ["message"],
  calls: ["ticket.wait"],
  emits: ["ticket.replied"],
  risk: ({ input }) => (input.internal ? "low" : "risky"),
  run,
});
test("S-022.2 the catalog holds an action from code, beside those from the model", () => {
  const catalog = catalogOf(reply);
  assert.deepEqual(
    catalog.filter(({ name }) => name.startsWith("ticket.")),
    [
      ...ofTicket.slice(0, 4),
      {
        ...{ name: "ticket.reply", owner: "app", source: "code", version: 1, summary: "Add a reply to a ticket" },
        input: {
          ticket: field("id", { collection: "ticket", target: true }, "required"),
          body: field("text", {}, "required", "notEmpty"),
          internal: field("boolean", { default: false }),
        },
        output: { message: field("id", { collection: "message" }, "required") },
        target: "ticket",
        takesVersion: false,
        systemWorkspaceOnly: false,
        writes: ["message"],
        creates: ["message"],
        changes: [],
        deletes: [],
        restores: [],
        rounds: {},
        calls: ["ticket.wait"],
        emits: ["ticket.replied"],
        permissions: ["ticket.reply", "ticket.wait"],
        risk: "by input",
      },
      ...ofTicket.slice(4),
    ],
  );
  assert.equal(counts.runs, 0);
});

test("S-022.3 what an action from code writes, and whether it takes a version", () => {
  const ofPlan = { name: "plan.test", input: { plan: target("plan") } };
  const onTicket = { input: { other: id("ticket"), at: target("ticket") } };
  const cases: [changes: object, expected: object][] = [
    [
      { ...onTicket, writes: ["ticket"] },
      { takesVersion: true, creates: ["ticket"], changes: ["ticket"], deletes: ["ticket"] },
    ],
    [{ writes: ["ticket"] }, { takesVersion: false, creates: ["ticket"], changes: ["ticket"], deletes: ["ticket"] }],
    [
      { ...onTicket, writes: ["ticket.subject"] },
      { takesVersion: true, creates: [], changes: ["ticket.subject"], deletes: [] },
    ],
    [
      { ...onTicket, writes: ["customer"] },
      { takesVersion: false, creates: ["customer"], changes: ["customer"], deletes: ["customer"] },
    ],
    [
      { name: "message.test", input: { at: target("message") }, writes: ["message"] },
      { takesVersion: false, creates: ["message"], changes: [], deletes: [] },
    ],
    // "csat.survey" is a collection, and not the field "survey" of "csat".
    [{ writes: ["csat.survey"] }, { creates: ["csat.survey"], changes: ["csat.survey"], deletes: ["csat.survey"] }],
    [
      { writes: ["message", "customer.name", "customer", "message"] },
      { writes: ["customer", "customer.name", "message"], changes: ["customer", "customer.name"] },
    ],
    [
      { calls: ["ticket.wait", "ticket.test", "ticket.close"] },
      { permissions: ["ticket.test", "ticket.close", "ticket.wait"] },
    ],
    // Only calling it restores, and writing the whole collection does not (rule 68).
    [
      { writes: ["ticket"], calls: ["ticket.restore"] },
      { restores: [], permissions: ["ticket.test", "ticket.restore"] },
    ],
    [{ writes: ["ticket", "customer.name"] }, { changes: ["customer.name", "ticket"] }],
    [onTicket, { target: "at", takesVersion: false }],
    [{ runsAs: "robot" }, { runsAs: "robot", risk: "low", systemWorkspaceOnly: false }],
    [ofPlan, { systemWorkspaceOnly: true, risk: "risky" }],
    [
      { ...ofPlan, risk: "forbidden" },
      { systemWorkspaceOnly: true, risk: "forbidden" },
    ],
    [
      { ...ofPlan, risk: () => "low" },
      { systemWorkspaceOnly: true, risk: "by input" },
    ],
  ];
  for (const [changes, expected] of cases) {
    const entry = entryOf(changes);
    const parts = Object.fromEntries(Object.entries(entry).filter(([key]) => Object.hasOwn(expected, key)));
    assert.deepEqual(parts, expected);
  }
  // Also when the app has a collection "csat".
  const definition = { ...least, name: "csat.test", input: { at: target("csat") }, writes: ["csat.survey"] };
  const both = modelOf([...model.collections, collection("csat", [])]);
  const catalog = goodCatalog(both, [{ owner: "app", definitions: [definition] }]);
  assert.equal(catalog.find(({ name }) => name === "csat.test")?.takesVersion, false);
  assert.ok(!("target" in entryOf({})) && !("runsAs" in entryOf({})));
});

test("S-022.3 the catalog is the same for every order of the authors", () => {
  const authors = [
    { owner: "csat", package: "@example/csat", definitions: [{ ...least, name: "csat.survey.send" }] },
    { owner: "app", definitions: [reply, least] },
  ];
  const catalog = goodCatalog(model, authors);
  assert.equal(catalog.find(({ name }) => name === "csat.survey.send")?.owner, "csat");
  assert.equal(JSON.stringify(goodCatalog(model, authors.toReversed())), JSON.stringify(catalog));
  assert.throws(() => makeCatalog(model, [...authors, { owner: "csat", definitions: [] }]), TypeError);
});

test("RFC 14 rule 12: a later change to a definition does not change the catalog", () => {
  const price = { amount: "1.00", currency: "EUR" };
  const options = ["a", "b"];
  const writes = ["message"];
  const definition = {
    ...least,
    input: { price: money({ default: price }), level: choice({ options }) },
    writes,
  };
  const catalog = catalogOf(definition);
  const before = JSON.stringify(catalog);
  price.amount = "9.00";
  options.push("c");
  writes.push("ticket");
  Object.assign(definition.input, { more: text() });
  definition.summary = "Changed";
  assert.equal(JSON.stringify(catalog), before);
  const parts: unknown[] = [catalog];
  for (const part of parts) {
    assert.ok(Object.isFrozen(part));
    parts.push(...Object.values(part as object).filter((inner) => typeof inner === "object"));
  }
});

const wrong: [what: string, changes: object, ...places: string[]][] = [
  [
    "no summary, input, output, risk or run",
    { summary: undefined, input: undefined, output: undefined, risk: undefined, run: undefined },
    "summary",
    "input",
    "output",
    "risk",
    "run",
  ],
  [
    "wrong forms",
    {
      summary: " \n",
      input: [],
      output: null,
      risk: "high",
      run: "x",
      writes: "ticket",
      calls: {},
      emits: 5,
      runsAs: 5,
    },
    "summary",
    "input",
    "output",
    "risk",
    "run",
    "writes",
    "calls",
    "emits",
    "runsAs",
  ],
  [
    "unknown entries last, sorted",
    { summary: 5, zoo: 1, "a b": 1, colour: 1, constructor: 1 },
    "summary",
    '["a b"]',
    "colour",
    "constructor",
    "zoo",
  ],
  ["an entry of a list", { writes: ["ticket", 5, null] }, "writes[1]", "writes[2]"],
  ["a getter", trapped({}, "summary"), "summary"],
];
for (const [what, changes, ...places] of wrong) {
  test(`S-022.2 refuses ${what}`, () => assertRefused(changes, places));
}

test("RFC 14 rules 4 and 65: a definition without a name that can be used is counted", () => {
  const isNamed = (name: unknown) =>
    problemsOf({ ...least, name }).every(({ code }) => code !== "action.invalid_definition");
  for (const name of [
    undefined,
    5,
    "",
    "ticket",
    ".reply",
    "ticket.",
    "ticket.Reply",
    "ticket.a b",
    "ticket.a\n",
    "ticket.toString",
    `ticket.${"a".repeat(41)}`,
  ]) {
    assert.ok(!isNamed(name), JSON.stringify(name));
  }
  assert.ok(isNamed("csat.survey.export") && isNamed(`ticket.${"a".repeat(40)}`));
  const outcome = makeCatalog(model, [
    {
      owner: "csat",
      package: "@example/csat",
      definitions: [{ ...least, name: 5 }, null, { ...least, name: "csat.survey.test", summary: "" }],
    },
    { owner: "app", definitions: [trapped({ ...least }, "name"), { ...least, name: "ticket\nFix: x.go", colour: 1 }] },
  ]);
  assert.deepEqual(!outcome.ok && outcome.problems.map(({ actions, where }) => [actions, where]), [
    [[], ["app: actions[0]: name"]],
    [["ticket\nFix: x.go"], ['app: "ticket\\nFix: x.go": name']],
    [["ticket\nFix: x.go"], ['app: "ticket\\nFix: x.go": colour']],
    [[], ["csat (@example/csat): actions[0]: name"]],
    [[], ["csat (@example/csat): actions[1]"]],
    [["csat.survey.test"], ["csat (@example/csat): csat.survey.test: summary"]],
  ]);
  assert.equal(counts.reads, 0);
});

test("S-022.2 the text of a problem says what is expected, and does not show the value", () => {
  const secret = "s3cret".repeat(9);
  const definition = {
    ...least,
    summary: undefined,
    output: trapped({}, "a"),
    calls: [5],
    risk: secret,
    "a\nFix: x": 1,
    input: {
      a: string({ max: 3, default: secret }),
      b: { type: "text", settings: trapped({}, "default") },
    },
  };
  assert.deepEqual(
    problemsOf(definition).map(({ message, fix }) => [message, fix]),
    [
      ["summary is missing.", "write a text with at least one character that is not a space."],
      ["input.a.default is no value of this field.", "write a text of at most 3 characters."],
      ["input.b.default is a getter.", "write a value of this field."],
      ["output.a is a getter.", "write a field, such as text({ required: true })."],
      ["risk has a wrong form.", 'write "low", "risky", "forbidden", or a function that gives one of these.'],
      ["calls[0] has a wrong form.", "write a text."],
      [
        '["a\\nFix: x"] is unknown.',
        "take it out, or write one of these: name, summary, input, output, risk, run, writes, calls, emits, later, rounds, runsAs.",
      ],
    ],
  );
});

test("RFC 23 rule 13: the catalog shows whose right counts for an ID", () => {
  const input = {
    a: target("ticket", { asRole: true }),
    b: id("plan", { asRole: true, required: true }),
    c: id("plan"),
  };
  const entry = entryOf({ runsAs: "robot", input });
  assert.deepEqual(
    Object.values(entry.input).map(({ settings, required }) => [settings, required]),
    [
      [{ collection: "ticket", target: true, asRole: true }, true],
      [{ collection: "plan", asRole: true }, true],
      [{ collection: "plan" }, false],
    ],
  );
});
