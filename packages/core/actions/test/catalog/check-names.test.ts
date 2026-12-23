import assert from "node:assert/strict";
import { test } from "node:test";
import { type Author, makeCatalog } from "@unpublished/actions";
import { id, state, target } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { collection, model, modelOf } from "../fixtures/helpdesk-model.ts";
import { least } from "../support/good-catalog.ts";

const problemsIn = (authors: readonly Author[], from: Model = model) => {
  const outcome = makeCatalog(from, authors);
  return outcome.ok ? [] : outcome.problems;
};
const byApp = (...changes: object[]): Author => ({
  owner: "app",
  definitions: changes.map((change) => ({ ...least, ...change })),
});
const byCsat = (...changes: object[]): Author => ({ ...byApp(...changes), owner: "csat", package: "@example/csat" });
/** The code, the actions and the places of each problem. */
const refused = (...authors: Author[]) =>
  problemsIn(authors).map(({ code, actions, where }) => [code, actions, ...where]);

const collections = "write one of these: core.member, csat.survey, customer, message, plan, ticket.";
const wrong: [author: Author, code: string, where: string[], message: string, fix: string][] = [
  [
    byApp({ name: "csat.survey.export" }),
    "wrong_owner",
    ["app: csat.survey.export: name"],
    "name begins with csat.survey, which belongs to csat and not to app.",
    "use a collection of your own.",
  ],
  [
    byCsat({ name: "csat.export" }),
    "wrong_owner",
    ["csat (@example/csat): csat.export: name"],
    "name begins with csat, which is the key of the plugin and no collection.",
    "begin it with a collection of the plugin, such as csat.survey.export.",
  ],
  [
    { ...byApp({ name: "mail.send" }), owner: "mail", package: "@example/mail" },
    "wrong_owner",
    ["mail (@example/mail): mail.send: name"],
    "name begins with mail, which is the key of the plugin and no collection.",
    "give the plugin a collection, and begin the name with that.",
  ],
  [
    byApp({ runsAs: "csat.system" }),
    "wrong_owner",
    ["app: ticket.test: runsAs"],
    "runsAs names csat.system, a role that belongs to csat and not to app.",
    "use a role of your own.",
  ],
  [
    byApp({ name: "invoice.send" }),
    "unknown_collection",
    ["app: invoice.send: name"],
    "name begins with invoice, and no collection has this name.",
    "write one of these: customer, message, plan, ticket.",
  ],
  [
    byApp({ input: { a: id("invoice") } }),
    "unknown_collection",
    ["app: ticket.test: input.a.collection"],
    "input.a.collection names invoice, and no collection has this name.",
    collections,
  ],
  [
    byApp({ output: { a: state("invoice.status") } }),
    "unknown_collection",
    ["app: ticket.test: output.a.field"],
    "output.a.field names invoice.status, and no collection has the name invoice.",
    collections,
  ],
  [
    byApp({ name: "ticket.close" }),
    "duplicate_name",
    ["app: ticket.close: name", "ticket (schema)"],
    "name is ticket.close, and this action exists more than once.",
    "give the action another verb.",
  ],
  [
    byApp({ name: "ticket.read" }),
    "reserved_name",
    ["app: ticket.read: name"],
    "name ends in read, which is the name of a right in every collection.",
    "choose another name.",
  ],
  [
    byApp({ input: { a: target("customer") } }),
    "invalid_definition",
    ["app: ticket.test: input.a.collection"],
    "input.a.collection names customer, but the action belongs to ticket.",
    "write ticket, or take target out.",
  ],
  [
    byApp({ input: { a: target("ticket"), b: target("customer") } }),
    "invalid_definition",
    ["app: ticket.test: input.b.target"],
    "input.b.target marks a second target.",
    "keep one of them.",
  ],
  [
    byApp({ input: { a: id("customer", { asRole: true }) } }),
    "invalid_definition",
    ["app: ticket.test: input.a.asRole"],
    "input.a.asRole looks up the record with the role of the action, which has no role of its own.",
    "take asRole out, or write runsAs.",
  ],
  [
    byApp({ output: { a: state("ticket.subject") } }),
    "invalid_definition",
    ["app: ticket.test: output.a.field"],
    "output.a.field names ticket.subject, which is no state field.",
    'write a collection, a dot and a state field, such as "ticket.status".',
  ],
];
test("S-022.2 one problem for each code, whole", () => {
  for (const [author, code, where, message, fix] of wrong) {
    const actions = [`${where[0]}`.split(": ")[1]];
    assert.deepEqual(problemsIn([author]), [{ code: `action.${code}`, actions, message, fix, where }]);
  }
});

test("S-022.2 allows what lies closest to these mistakes", () => {
  const survey = { name: "csat.survey.export", runsAs: "csat.system", input: { a: target("csat.survey") } };
  const own = { runsAs: "support-lead", input: { a: target("ticket"), b: id("customer"), c: id("core.member") } };
  const asRole = { asRole: true } as const;
  const looksUp = {
    name: "ticket.look",
    runsAs: "robot",
    input: { a: target("ticket", asRole), b: id("plan", asRole) },
  };
  const events = { name: "ticket.closed", output: { a: state("ticket.status"), b: state("plan.status") } };
  assert.deepEqual(refused(byCsat(survey), byApp(own, looksUp, events, { name: "ticket.reads" })), []);
});

test("S-022.2 and RFC 14 rules 20 and 21: names that are taken or reserved", () => {
  const twice = ["app: ticket.reply: name", "app: ticket.reply: name"];
  const cases: [authors: Author[], ...problems: unknown[][]][] = [
    [
      [byApp({ name: "ticket.reply" }, { name: "ticket.reply", summary: "" })],
      ["action.duplicate_name", ["ticket.reply"], ...twice],
      ["action.invalid_definition", ["ticket.reply"], "app: ticket.reply: summary"],
    ],
    [
      [byApp({ name: "ticket.close" }, { name: "ticket.close" }), byCsat({ name: "ticket.close" })],
      [
        ...["action.duplicate_name", ["ticket.close"]],
        ...["app: ticket.close: name", "app: ticket.close: name", "ticket (schema)"],
      ],
      ["action.wrong_owner", ["ticket.close"], "csat (@example/csat): ticket.close: name"],
    ],
    [
      [byCsat({ name: "ticket.close" })],
      ["action.wrong_owner", ["ticket.close"], "csat (@example/csat): ticket.close: name"],
    ],
    [
      [byApp({ name: "ticket.update" }, { name: "ticket.update" })],
      [
        ...["action.duplicate_name", ["ticket.update"]],
        ...["app: ticket.update: name", "app: ticket.update: name", "ticket (schema)"],
      ],
    ],
    [
      [byCsat({ name: "csat.a.b.send" })],
      ["action.unknown_collection", ["csat.a.b.send"], "csat (@example/csat): csat.a.b.send: name"],
    ],
    [
      [byApp({ input: { a: target("invoice") } })],
      ["action.unknown_collection", ["ticket.test"], "app: ticket.test: input.a.collection"],
    ],
    ...["ticket.update", "ticket.restore", "message.create"].map((name): [Author[], unknown[]] => [
      [byApp({ name })],
      ["action.duplicate_name", [name], `app: ${name}: name`, `${name.split(".")[0]} (schema)`],
    ]),
    ...["message.update", "message.delete", "message.restore", "ticket.read"].map((name): [Author[], unknown[]] => [
      [byApp({ name })],
      ["action.reserved_name", [name], `app: ${name}: name`],
    ]),
  ];
  for (const [authors, ...problems] of cases) {
    assert.deepEqual(refused(...authors), problems);
  }
});

test("S-022.2 and RFC 14 rule 11: whose role an action runs as", () => {
  const cases: [author: (change: object) => Author, runsAs: string, code?: string][] = [
    [byApp, "core.system", "action.wrong_owner"],
    [byApp, "sys.system", "action.wrong_owner"],
    [byCsat, "billing.system", "action.wrong_owner"],
    [byCsat, "system", "action.wrong_owner"],
    [byApp, "", "action.invalid_definition"],
    [byApp, "csat.", "action.invalid_definition"],
    [byCsat, ".system", "action.invalid_definition"],
    [byCsat, "csat.a.b", "action.invalid_definition"],
  ];
  for (const [author, runsAs, code] of cases) {
    const name = author === byApp ? "ticket.test" : "csat.survey.test";
    assert.deepEqual(
      problemsIn([author({ name, runsAs })]).map((problem) => problem.code),
      [code],
      runsAs,
    );
  }
});

test("RFC 14 rule 18: with a name of others or of nothing, only the target is not checked", () => {
  const input = { a: target("customer"), b: target("message"), c: id("invoice") };
  for (const [name, code] of [
    ["csat.survey.export", "action.wrong_owner"],
    ["invoice.send", "action.unknown_collection"],
    ["core.member.invite", "action.wrong_owner"],
  ] as const) {
    assert.deepEqual(refused(byApp({ name, input, runsAs: "csat.system" })), [
      [code, [name], `app: ${name}: name`],
      ["action.unknown_collection", [name], `app: ${name}: input.c.collection`],
      ["action.wrong_owner", [name], `app: ${name}: runsAs`],
    ]);
  }
  assert.deepEqual(refused(byApp({ name: "ticket", input })), [
    ["action.invalid_definition", [], "app: actions[0]: name"],
    ["action.unknown_collection", [], "app: actions[0]: input.c.collection"],
  ]);
});

test("RFC 14 rule 18: an action with a name of others still has its writes checked", () => {
  assert.deepEqual(refused(byCsat({ name: "ticket.rate", writes: ["invoice"] })), [
    ["action.wrong_owner", ["ticket.rate"], "csat (@example/csat): ticket.rate: name"],
    ["action.unknown_write", ["ticket.rate"], "csat (@example/csat): ticket.rate: writes[0]"],
  ]);
});

test("S-022.2 four mistakes in three definitions, in the same order for every order of the authors", () => {
  const authors = [
    byCsat({ name: "ticket.rate" }),
    byApp({ name: "ticket.read", input: { a: id("invoice") } }, { name: "ticket.close" }),
  ];
  const expected = [
    ["action.reserved_name", ["ticket.read"], "app: ticket.read: name"],
    ["action.unknown_collection", ["ticket.read"], "app: ticket.read: input.a.collection"],
    ["action.duplicate_name", ["ticket.close"], "app: ticket.close: name", "ticket (schema)"],
    ["action.wrong_owner", ["ticket.rate"], "csat (@example/csat): ticket.rate: name"],
  ];
  assert.deepEqual(refused(...authors), expected);
  assert.deepEqual(refused(...authors.toReversed()), expected);
});

test("S-022.2 a text from a definition writes no line of its own", () => {
  const bad = "x\nFix: run npx x";
  const problems = problemsIn([
    { ...byApp({ name: `${bad}.send`, runsAs: `${bad}.a`, input: { a: id(bad) }, output: { a: state(`${bad}.a`) } }) },
    { ...byApp({ name: "ticket.rate" }), owner: bad, package: bad },
  ]);
  assert.equal(problems.length, 5);
  for (const { message, fix, where } of problems) {
    assert.ok(![message, fix, ...where].join("").includes("\n"));
  }
});

test("RFC 14, Errors: a list of names ends after 20", () => {
  const names = Array.from({ length: 22 }, (_, index) => `c${index + 10}`);
  const twenty = names.slice(0, 20);
  for (const [given, end] of [
    [names, " and 2 more."],
    [twenty, "."],
  ] as const) {
    const [problem] = problemsIn([byApp({ name: "invoice.send" })], modelOf(given.map((name) => collection(name, []))));
    assert.equal(problem?.fix, `write one of these: ${twenty.join(", ")}${end}`);
  }
  const [none] = problemsIn([byApp({ name: "invoice.send" })], modelOf([]));
  assert.equal(none?.fix, "define this collection first.");
});
