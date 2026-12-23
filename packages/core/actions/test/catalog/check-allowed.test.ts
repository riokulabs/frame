import assert from "node:assert/strict";
import { test } from "node:test";
import { type Author, makeCatalog } from "@unpublished/actions";
import type { ActionProblem } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { allowedFor } from "../../src/catalog/check-allowed.ts";
import { collection, model, modelOf } from "../fixtures/helpdesk-model.ts";
import { least } from "../support/good-catalog.ts";

// Beside csat, a plugin whose key begins with the same letters.
const field = { owner: "csat2", id: "fld_note", name: "note", type: "text", required: false } as const;
const other = collection("csat2.survey", [field], { owner: "csat2", id: "col_survey2" });
// Deleting a record of csat.survey deletes the remarks of the app about it.
const about: Field = {
  ...{ owner: "app", id: "fld_survey", name: "survey", type: "relation", target: { owner: "csat", id: "col_survey" } },
  ...{ global: false, onDelete: "cascade", required: true, unique: false },
};
const remark = collection("remark", [about]);
const collections = model.collections.map((entry) =>
  entry.name === "csat.survey"
    ? {
        ...entry,
        pointedAtBy: [{ collection: { owner: "app", id: "col_remark" }, field: { owner: "app", id: "fld_survey" } }],
      }
    : entry,
);
const helpdesk = modelOf([...collections, other, remark]);

const problemsIn = (...authors: Author[]) => {
  const outcome = makeCatalog(helpdesk, authors);
  return outcome.ok ? [] : outcome.problems;
};
const submit = (writes: string[], rest: object = {}) => ({ ...least, name: "csat.survey.submit", writes, ...rest });
const csat = (writes: string[], mayWrite?: string[], rest?: object): Author => ({
  ...{ owner: "csat", package: "@example/csat", definitions: [submit(writes, rest)] },
  ...(mayWrite === undefined ? {} : { mayWrite }),
});
const codes = (problems: readonly ActionProblem[]) => problems.map(({ code, where }) => [code, ...where]);
const at = (index: number) => `csat (@example/csat): csat.survey.submit: writes[${index}]`;
const refused = (index: number) => ["action.write_not_allowed", at(index)];
const forbidden = (index: number) => ["action.forbidden_write", at(index)];

test("S-022.3 a plugin writes the collections of others only when the app names them for it", () => {
  const cases: [what: string, Author, problems: string[][]][] = [
    ["its own, and what goes with a delete", csat(["csat.survey", "csat.survey.score"]), []],
    [
      "no yes",
      csat(["ticket", "csat.survey", "ticket.priority", "csat2.survey"]),
      [refused(0), refused(2), refused(3)],
    ],
    ["an empty yes", csat(["ticket"], []), [refused(0)]],
    ["a yes", csat(["ticket", "ticket.priority", "csat2.survey.note"], ["ticket", "csat2.survey"]), []],
    ["a yes for others", csat(["ticket", "message", "csat2.survey"], ["ticket"]), [refused(1), refused(2)]],
    ["an update that writes more", csat(["ticket", "customer"], ["ticket"]), [refused(1)]],
    [
      "a yes for a field is none",
      csat(["ticket.priority"], ["ticket.priority"]),
      [["action.unknown_collection", 'app.config.json: mayWrite["@example/csat"][0]'], refused(0)],
    ],
    ["a yes for what needs none", csat(["csat.survey"], ["csat.survey", "customer"]), []],
    ["a state", csat(["ticket.status"]), [forbidden(0)]],
    ["a state, with a yes", csat(["ticket.status"], ["ticket"]), [forbidden(0)]],
    ["the core, with a yes", csat(["core.member"], ["core.member"]), [forbidden(0)]],
    ["the other side of rule 24, with a yes", csat(["plan", "plan.name"], ["plan"]), [forbidden(0), forbidden(1)]],
    ["what does not exist", csat(["ticket.mood"]), [["action.unknown_write", at(0)]]],
  ];
  for (const [what, author, problems] of cases) {
    assert.deepEqual(codes(problemsIn(author)), problems, what);
  }
});

const own = (name: string, writes: string[], calls: string[] = []) => ({ ...least, name, writes, calls });
const helpers: Author[] = [
  {
    owner: "app",
    definitions: [
      own("ticket.look", []),
      own("ticket.tidy", ["ticket.priority", "message"]),
      own("ticket.sweep", [], ["ticket.look", "ticket.wipe"]),
      own("ticket.wipe", [], ["ticket.sweep", "customer.delete"]),
      own("ticket.split", ["message"], ["ticket.join", "ticket.tidy"]),
      own("ticket.join", ["ticket.priority"], ["ticket.split"]),
      own("ticket.copy", [], ["csat2.survey.copy"]),
      own("ticket.ask", ["csat.survey"], ["csat.survey.submit"]),
    ],
  },
  {
    ...{ owner: "csat2", mayWrite: ["customer", "ticket"] },
    definitions: [own("csat2.survey.copy", ["csat2.survey", "ticket"], ["customer.delete"])],
  },
];
const refusedCall = (index: number) => [
  "action.write_not_allowed",
  `csat (@example/csat): csat.survey.submit: calls[${index}]`,
];

test("RFC 14 rule 26: a plugin calls what writes the collections of others only when the app names them for it", () => {
  const ofTicket = ["ticket.create", "ticket.update", "ticket.delete", "ticket.restore", "ticket.close"];
  const cases: [what: string, calls: string[], mayWrite: string[], problems: string[][]][] = [
    ["each kind, without a yes", ofTicket, ["customer"], [0, 1, 2, 3, 4].map(refusedCall)],
    ["each kind, with it", ofTicket, ["ticket"], []],
    ["its own, and what goes with a delete", ["csat.survey.delete", "csat.survey.submit"], [], []],
    ["what writes nothing", ["ticket.look"], [], []],
    ["two collections, one with a yes", ["ticket.tidy"], ["ticket"], [refusedCall(0)]],
    ["two collections, both with it", ["ticket.tidy"], ["message", "ticket"], []],
    ["through actions of the app, in a circle", ["ticket.look", "ticket.sweep"], ["ticket"], [refusedCall(1)]],
    ["the same with a yes", ["ticket.sweep"], ["customer"], []],
    ["two that call each other, and message in two ways", ["ticket.split"], [], [refusedCall(0)]],
    ["the same from the other one", ["ticket.join"], ["ticket"], [refusedCall(0)]],
    ["the same with what both write", ["ticket.split", "ticket.join"], ["message", "ticket"], []],
    ["another plugin", ["csat2.survey.copy"], ["ticket"], [refusedCall(0)]],
    ["another plugin through the app", ["ticket.copy"], ["ticket"], [refusedCall(0)]],
    ["another plugin that writes with a yes of its own", ["ticket.copy"], ["csat2.survey"], [refusedCall(0)]],
    ["both", ["ticket.copy", "csat2.survey.copy"], ["csat2.survey", "ticket"], []],
    ["back to itself", ["ticket.ask"], [], []],
    ["what is not there", ["ticket.gone"], [], [["action.unknown_call", refusedCall(0)[1] ?? ""]]],
    ["the other side of rule 24", ["plan.delete"], [], [["action.forbidden_call", refusedCall(0)[1] ?? ""]]],
  ];
  for (const [what, calls, mayWrite, problems] of cases) {
    assert.deepEqual(codes(problemsIn(...helpers, csat([], mayWrite, { calls }))), problems, what);
  }
});

test("RFC 14 rule 26: what a plugin writes too much stands once, and not again where it calls its own action", () => {
  const definitions = [submit([], { calls: ["csat.survey.tidy"] }), own("csat.survey.tidy", ["ticket"])];
  assert.deepEqual(codes(problemsIn({ owner: "csat", definitions })), [
    ["action.write_not_allowed", "csat: csat.survey.tidy: writes[0]"],
  ]);
});

test("RFC 14 rule 26: what the app reads when a plugin calls too much", () => {
  assert.deepEqual(problemsIn(...helpers, csat([], [], { calls: ["ticket.tidy", "ticket.sweep"] })), [
    {
      code: "action.write_not_allowed",
      actions: ["csat.survey.submit"],
      message:
        "csat.survey.submit says that it calls ticket.tidy, and that writes message and ticket, but the app does not let csat (@example/csat) write them. " +
        "If the app allows it, this plugin, also in later versions, could create, change and delete all records of message and ticket.",
      where: ["csat (@example/csat): csat.survey.submit: calls[0]"],
      fix: 'if you want this, add "message" and "ticket" to mayWrite["@example/csat"] in app.config.json. Otherwise take the plugin out.',
    },
    {
      code: "action.write_not_allowed",
      actions: ["csat.survey.submit"],
      message:
        "csat.survey.submit says that it calls ticket.sweep, and that writes customer, but the app does not let csat (@example/csat) write customer. " +
        "If the app allows it, this plugin, also in later versions, could create, change and delete all records of customer.",
      where: ["csat (@example/csat): csat.survey.submit: calls[1]"],
      fix: 'if you want this, add "customer" to mayWrite["@example/csat"] in app.config.json. Otherwise take the plugin out.',
    },
  ]);
});

test("S-022.3 the yes for one plugin is none for another, and the app needs none", () => {
  const csat2: Author = {
    ...{ owner: "csat2", package: "@example/csat2", mayWrite: ["ticket"] },
    definitions: [{ ...least, name: "csat2.survey.copy", writes: ["ticket", "csat.survey"] }],
  };
  const app: Author = { owner: "app", definitions: [{ ...least, writes: ["ticket", "csat.survey"] }] };
  assert.deepEqual(codes(problemsIn(csat2, app, csat(["ticket"]))), [
    refused(0),
    ["action.write_not_allowed", "csat2 (@example/csat2): csat2.survey.copy: writes[1]"],
  ]);
});

test("RFC 14 rule 64: what the app reads when a plugin writes too much, and when it names what is not there", () => {
  assert.deepEqual(problemsIn(csat(["ticket.priority"], ["invoice", "ticket.x"])), [
    {
      code: "action.unknown_collection",
      actions: [],
      message: "The app lets csat (@example/csat) write invoice, and no collection has this name.",
      where: ['app.config.json: mayWrite["@example/csat"][0]'],
      fix: "write one of these: core.member, csat.survey, csat2.survey, customer, message, plan, remark, ticket.",
    },
    {
      code: "action.unknown_collection",
      actions: [],
      message: "The app lets csat (@example/csat) write ticket.x, and no collection has this name.",
      where: ['app.config.json: mayWrite["@example/csat"][1]'],
      fix: "write one of these: core.member, csat.survey, csat2.survey, customer, message, plan, remark, ticket.",
    },
    {
      code: "action.write_not_allowed",
      actions: ["csat.survey.submit"],
      message:
        "csat.survey.submit says that it writes ticket.priority, but the app does not let csat (@example/csat) write ticket. " +
        "If the app allows it, this plugin, also in later versions, could create, change and delete all records of ticket.",
      where: ["csat (@example/csat): csat.survey.submit: writes[0]"],
      fix: 'if you want this, add "ticket" to mayWrite["@example/csat"] in app.config.json. Otherwise take the plugin out.',
    },
  ]);
});

test("RFC 14 rule 57: what is wrong in mayWrite stands before the definitions of the app", () => {
  const app: Author = { owner: "app", definitions: [{ ...least, summary: "" }] };
  const wrong: Author = { owner: "a", package: "a-package", definitions: [], mayWrite: ["ticket", "x"] };
  assert.deepEqual(codes(problemsIn(app, csat([], ["", "ticket", "invoice"]), wrong)), [
    ["action.unknown_collection", 'app.config.json: mayWrite["a-package"][1]'],
    ["action.unknown_collection", 'app.config.json: mayWrite["@example/csat"][0]'],
    ["action.unknown_collection", 'app.config.json: mayWrite["@example/csat"][2]'],
    ["action.invalid_definition", "app: ticket.test: summary"],
  ]);
});

test("RFC 14 rules 55 and 56: the yes belongs to the package that the app names, and to no other", () => {
  const mayWrite = { "@example/csat": ["ticket"], "not-enabled": ["invoice"] };
  assert.deepEqual(allowedFor(mayWrite, "@example/csat"), ["ticket"]);
  // The second has the same key, "csat".
  for (const name of ["@example/other", "@other/csat", "csat", "constructor", "__proto__", "toString"]) {
    assert.deepEqual(allowedFor(mayWrite, name), [], name);
  }
  assert.deepEqual(allowedFor({}, "constructor"), []);
  assert.deepEqual(allowedFor(undefined, "@example/csat"), []);
});
