import assert from "node:assert/strict";
import { test } from "node:test";
import { definitionPlace, entryAt, type Found, inside, toProblems } from "../../src/catalog/place.ts";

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
