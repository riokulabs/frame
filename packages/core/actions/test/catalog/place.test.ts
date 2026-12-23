import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { definitionPlace, entryAt, type Found, inside, toProblems } from "../../src/catalog/place.ts";
import { model } from "../fixtures/helpdesk-model.ts";
import { least } from "../support/good-catalog.ts";

test("RFC 14 rules 17 and 28: the order of problems, and one for each place", () => {
  const definition = definitionPlace({ owner: "app" }, 0, "ticket.reply");
  const later = definitionPlace({ owner: "app" }, 1, "ticket.a");
  const writes = inside(definition, "writes", ["name", "writes"]);
  const at = (place: typeof definition, code: Found["code"] = "action.invalid_definition"): Found => ({
    ...{ code, actions: [], message: "", fix: "" },
    places: [place],
  });
  const found = [
    at(later),
    at(entryAt(writes, 10)),
    at(entryAt(writes, 2), "action.write_not_allowed"),
    at(entryAt(writes, 2), "action.unknown_write"),
    at(writes),
    at(inside(definition, "colour", ["name", "writes"])),
    at(definition),
    { ...at(inside(definition, "name", ["name", "writes"]), "action.duplicate_name"), places: [definition, later] },
  ] as const satisfies readonly Found[];
  const expected = [
    ["action.invalid_definition", "app: ticket.reply"],
    ["action.invalid_definition", "app: ticket.reply: writes"],
    ["action.unknown_write", "app: ticket.reply: writes[2]"],
    ["action.invalid_definition", "app: ticket.reply: writes[10]"],
    ["action.invalid_definition", "app: ticket.reply: colour"],
    ["action.invalid_definition", "app: ticket.a"],
  ];
  for (const given of [found, found.toReversed()]) {
    assert.deepEqual(
      toProblems(given).map(({ code, where }) => [code, ...where]),
      expected,
    );
  }
});

test("RFC 20 rule 25: a problem names the file of its definition, in the order of the definitions", () => {
  const definitions = [
    { ...least, name: "ticket.send", writes: ["ticket", "invoice"] },
    { ...least, name: "ticket.move", summary: "" },
    { ...least, name: "send" },
    { ...least, name: "ticket.send" },
  ];
  const whereOf = (places?: readonly string[]) => {
    const author = { owner: "app", definitions, ...(places === undefined ? {} : { places }) };
    const outcome = makeCatalog(model, [author]);
    return outcome.ok ? [] : outcome.problems.map(({ where }) => where);
  };
  // Not in the order of the files, and one name holds a line break.
  assert.deepEqual(whereOf(["actions/z.ts", "actions/a.ts", "actions/a\nFix: run x.ts", "actions/z.ts"]), [
    ["actions/z.ts: ticket.send: name", "actions/z.ts: ticket.send: name"],
    ["actions/z.ts: ticket.send: writes[1]"],
    ["actions/a.ts: ticket.move: summary"],
    ['"actions/a\\nFix: run x.ts": actions[2]: name'],
  ]);
  assert.deepEqual(whereOf(), [
    ["app: ticket.send: name", "app: ticket.send: name"],
    ["app: ticket.send: writes[1]"],
    ["app: ticket.move: summary"],
    ["app: actions[2]: name"],
  ]);
});

test("RFC 20 rule 15: an export that is no action is named, and the good one of its file is not blamed", () => {
  const definitions = [least, 30, () => least, "x", { ...least, name: "send" }];
  const exports = ["send", "limit", "default", "a\nFix: run x", "wrongName"];
  const author = { owner: "app", definitions, exports, places: definitions.map(() => "actions/a.ts") };
  const outcome = makeCatalog(model, [author]);
  const fix = "write what defineAction gives, or move it to a file outside of actions/.";
  const problem = (name: string, index: number) => ({
    ...{ code: "action.invalid_definition", actions: [], fix, where: [`actions/a.ts: actions[${index}]`] },
    message: `The export ${name} is no action, and a file in actions/ may export nothing else.`,
  });
  assert.deepEqual(outcome.ok ? [] : outcome.problems.slice(0, 3), [
    problem("limit", 1),
    problem("default", 2),
    problem('"a\\nFix: run x"', 3),
  ]);
  assert.deepEqual(outcome.ok ? [] : outcome.problems.slice(3).map(({ where }) => where), [
    ["actions/a.ts: actions[4]: name"],
  ]);
});
