import assert from "node:assert/strict";
import { test } from "node:test";
import { type Author, makeCatalog } from "@unpublished/actions";
import { id, target } from "@unpublished/contracts";
import { model } from "../fixtures/helpdesk-model.ts";
import { least, problemsOf } from "../support/good-catalog.ts";

const problemsIn = (...authors: Author[]) => {
  const outcome = makeCatalog(model, authors);
  return outcome.ok ? [] : outcome.problems;
};
/** Each problem of an action of the app as its code and its place behind the name of the action. */
const refused = (changes: object) => {
  const definition = { ...least, ...changes };
  const problems = problemsOf(definition);
  for (const { actions } of problems) {
    assert.deepEqual(actions, [definition.name]);
  }
  return problems.map(({ code, where }) => [code, ...where.map((place) => place.split(": ")[2])]);
};

test("S-022.3 what an action cannot write", () => {
  const cases: [entry: string, code?: string][] = [
    ["ticket"],
    ["ticket.subject"],
    ["ticket.assignee"],
    ["message"],
    ["csat.survey"],
    ["csat.survey.score"],
    ["ticket.mood", "action.unknown_write"],
    ["message.mood", "action.unknown_write"],
    ["invoice", "action.unknown_write"],
    ["invoice.id", "action.unknown_write"],
    ["core.team", "action.unknown_write"],
    ["subject", "action.unknown_write"],
    ["", "action.unknown_write"],
    ["ticket.", "action.unknown_write"],
    ["constructor", "action.unknown_write"],
    ["ticket.constructor", "action.unknown_write"],
    ["ticket.status", "action.forbidden_write"],
    ["ticket.number", "action.forbidden_write"],
    ...["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy", "workspaceId", "editVersion"].map(
      (name): [string, string] => [`ticket.${name}`, "action.forbidden_write"],
    ),
    ["message.body", "action.forbidden_write"],
    ["core.member", "action.forbidden_write"],
    ["core.member.name", "action.forbidden_write"],
  ];
  assert.deepEqual(
    refused({ writes: cases.map(([entry]) => entry) }),
    cases.flatMap(([, code], index) => (code === undefined ? [] : [[code, `writes[${index}]`]])),
  );
});

test("S-022.3 nothing global in an action of a workspace, and the reverse", () => {
  assert.deepEqual(
    refused({
      name: "plan.test",
      input: { plan: target("plan"), ticket: id("ticket"), member: id("core.member") },
      output: { plan: id("plan"), message: id("message") },
      writes: ["plan", "plan.name", "ticket", "ticket.subject"],
      calls: ["plan.withdraw", "ticket.wait"],
      emits: ["plan.raised", "ticket.raised"],
    }),
    [
      ["action.invalid_definition", "input.ticket"],
      ["action.invalid_definition", "input.member"],
      ["action.invalid_definition", "output.message"],
      ["action.forbidden_write", "writes[2]"],
      ["action.forbidden_write", "writes[3]"],
      ["action.forbidden_call", "calls[1]"],
      ["action.invalid_event", "emits[1]"],
    ],
  );
  assert.deepEqual(
    refused({
      input: { plan: id("plan") },
      output: { plan: id("plan") },
      writes: ["ticket", "plan", "plan.name"],
      calls: ["ticket.wait", "plan.withdraw"],
      emits: ["ticket.raised", "plan.raised"],
    }),
    [
      ["action.forbidden_write", "writes[1]"],
      ["action.forbidden_write", "writes[2]"],
      ["action.forbidden_call", "calls[1]"],
      ["action.invalid_event", "emits[1]"],
    ],
  );
});

test("S-022.3 an action calls only actions that exist, also one with a mistake, and itself in a circle", () => {
  const calling = (name: string, ...calls: string[]) => ({ ...least, name, calls });
  const problems = problemsIn(
    {
      owner: "app",
      definitions: [
        calling("ticket.one", "ticket.one", "ticket.two", "ticket.create", "csat.survey.send"),
        calling("ticket.two", "ticket.one", "ticket.broken", "ticket.Broken"),
        calling("ticket.three", "ticket.nothing", "message.delete", "ticket.read", "ticket", "invoice.send"),
        { ...least, name: "ticket.broken", summary: "" },
        { ...least, name: "ticket.Broken" },
      ],
    },
    { owner: "csat", definitions: [{ ...least, name: "csat.survey.send" }] },
  );
  assert.deepEqual(
    problems.map(({ code, actions, where }) => [code, actions, ...where]),
    [
      ...[0, 1, 2, 3, 4].map((index) => [
        "action.unknown_call",
        ["ticket.three"],
        `app: ticket.three: calls[${index}]`,
      ]),
      ["action.invalid_definition", ["ticket.broken"], "app: ticket.broken: summary"],
      ["action.invalid_definition", [], "app: actions[4]: name"],
    ],
  );
});

test("S-022.3 which events an author can emit", () => {
  const cases: [event: string, isRight?: true][] = [
    ["ticket.replied", true],
    ["ticket.closed", true],
    ["ticket.Replied"],
    ["replied"],
    ["ticket."],
    ["ticket.a b"],
    ["ticket.toString"],
    ["ticket.created"],
    ["ticket.updated"],
    ["ticket.deleted"],
    ["ticket.restored"],
    ["invoice.sent"],
    ["core.member.invited"],
    ["csat.survey.sent"],
  ];
  assert.deepEqual(
    refused({ emits: cases.map(([event]) => event) }),
    cases.flatMap(([, isRight], index) => (isRight ? [] : [["action.invalid_event", `emits[${index}]`]])),
  );
  const emits = ["csat.survey.sent", "ticket.replied", "csat.sent"];
  const problems = problemsIn({ owner: "csat", definitions: [{ ...least, name: "csat.survey.send", emits }] });
  assert.deepEqual(
    problems.map(({ code, where }) => [code, ...where]),
    [
      ["action.invalid_event", "csat: csat.survey.send: emits[1]"],
      ["action.invalid_event", "csat: csat.survey.send: emits[2]"],
    ],
  );
});

test("RFC 14 rule 18: without a collection of its own, all but the rule on global collections is checked", () => {
  const changes = { calls: ["plan.withdraw", "ticket.nothing"] };
  const problems = problemsIn(
    {
      owner: "app",
      definitions: [
        { ...least, ...changes, name: "ticket.Test" },
        { ...least, ...changes, name: "a.b" },
      ],
    },
    { owner: "csat", mayWrite: ["plan"], definitions: [{ ...least, ...changes, name: "ticket.test" }] },
  );
  assert.deepEqual(
    problems
      .filter(({ where }) => where[0]?.includes("calls"))
      .map(({ code, actions, where }) => [code, actions, ...where]),
    [
      ["action.unknown_call", [], "app: actions[0]: calls[1]"],
      ["action.unknown_call", ["a.b"], "app: a.b: calls[1]"],
      ["action.unknown_call", ["ticket.test"], "csat: ticket.test: calls[1]"],
    ],
  );
});

test("S-022.3 the text of a problem names the action and the entry, each on its line", () => {
  const texts = (changes: object) => problemsOf({ ...least, ...changes }).map(({ message, fix }) => [message, fix]);
  const takeOut = "take it out.";
  const allActions =
    "write one of these: csat.survey.create, csat.survey.delete, csat.survey.restore, csat.survey.update, " +
    "customer.create, customer.delete, customer.restore, customer.update, message.create, ticket.close, " +
    "ticket.create, ticket.delete, ticket.reopen, ticket.restore, ticket.update, ticket.wait.";
  const ownEvent = "use a collection of your own and a word of your own.";
  assert.deepEqual(
    texts({
      writes: ["ticket.mood", "ticket.status", "ticket.number", "ticket.id", "message.body", "core.member", "plan"],
      calls: ["ticket\nFix: x", "plan.withdraw"],
      emits: ["ticket.created", "csat.survey.sent", "plan.raised"],
    }),
    [
      [
        "ticket.test says that it writes ticket.mood, which does not exist.",
        "write one of these: ticket, ticket.assignee, ticket.priority, ticket.requester, ticket.resolution, ticket.subject.",
      ],
      [
        "ticket.test says that it writes ticket.status, a state, which only a transition changes.",
        "call its transition.",
      ],
      ["ticket.test says that it writes ticket.number, a number, which only the framework gives.", takeOut],
      ["ticket.test says that it writes ticket.id, a field of every record, which only the framework writes.", takeOut],
      ["ticket.test says that it writes message.body, but a record of message never changes.", takeOut],
      ["ticket.test says that it writes core.member, which only the framework writes.", takeOut],
      ["ticket.test says that it writes plan, which is global, but ticket belongs to a workspace.", takeOut],
      ['ticket.test says that it calls "ticket\\nFix: x", which does not exist.', allActions],
      ["ticket.test says that it calls plan.withdraw, which is global, but ticket belongs to a workspace.", takeOut],
      ["ticket.test says that it emits ticket.created, which only the framework emits.", ownEvent],
      [
        "ticket.test says that it emits csat.survey.sent, and an event of this app has another form.",
        'write a collection of this app, a dot and a word of your own, such as "ticket.sent".',
      ],
      ["ticket.test says that it emits plan.raised, which is global, but ticket belongs to a workspace.", ownEvent],
    ],
  );
  assert.deepEqual(texts({ name: "plan.test", input: { ticket: id("ticket") }, writes: ["ticket"] }), [
    ["input.ticket is the ID of a record that belongs to a workspace, but plan is global.", takeOut],
    ["plan.test says that it writes ticket, which belongs to a workspace, but plan is global.", takeOut],
  ]);
  assert.deepEqual(
    texts({ name: "ticket.Test", writes: ["ticket.mood"] })[1]?.[0],
    "The definition says that it writes ticket.mood, which does not exist.",
  );
});

test("S-022.3 a wrong name in writes or calls lists only what this author may name", () => {
  const fixes = (author: Omit<Author, "definitions">, changes: object, schema = model) => {
    const outcome = makeCatalog(schema, [{ ...author, definitions: [{ ...least, ...changes }] }]);
    return outcome.ok ? [] : outcome.problems.map(({ code, fix }) => [code, fix]);
  };
  const app = { owner: "app" };
  const wrong = "action.unknown_write";
  assert.deepEqual(fixes(app, { writes: ["tickets", "message.mood"] }), [
    [wrong, "write one of these: csat.survey, customer, message, ticket."],
    [wrong, "write one of these: message."],
  ]);
  const survey = { name: "csat.survey.test", writes: ["ticket.mood"] };
  const csat = { owner: "csat", package: "@example/csat" };
  assert.deepEqual(fixes(csat, survey), [[wrong, "write one of these: csat.survey."]]);
  assert.deepEqual(fixes({ ...csat, mayWrite: ["customer"] }, survey)[0], [
    wrong,
    "write one of these: csat.survey, customer.",
  ]);
  assert.deepEqual(fixes(app, { name: "plan.test", calls: ["plan.end"] }), [
    ["action.unknown_call", "write one of these: plan.create, plan.delete, plan.restore, plan.update, plan.withdraw."],
  ]);
  const many = Array.from({ length: 25 }, (_, index) => ({ ...least, name: `ticket.a${10 + index}`, writes: [] }));
  const outcome = makeCatalog(model, [{ ...app, definitions: [...many, { ...least, calls: ["ticket.tset"] }] }]);
  const names = Array.from({ length: 11 }, (_, index) => `ticket.a${10 + index}`).join(", ");
  assert.match(
    outcome.ok ? "" : (outcome.problems[0]?.fix ?? ""),
    new RegExp(`message.create, ${names} and 21 more\\.$`, "u"),
  );
  const nothing = { ...model, collections: [] };
  assert.deepEqual(fixes(app, { writes: ["a"], calls: ["a.b"] }, nothing).slice(-2), [
    [wrong, "there is no collection that it may write, so define one first."],
    ["action.unknown_call", "there is no other action that it may call, so define it first."],
  ]);
});
