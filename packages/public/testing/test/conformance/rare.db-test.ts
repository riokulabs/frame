// Rare values are saved, read, compared, sorted and paged in a real app (RFC 33 rule 32, S-053.2). Both setups are the same
// server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkConformance } from "@unpublished/testing";
import { databasesOfTheKit } from "../support/relay.ts";
import { appWith, field, schema } from "./support/rare-app.ts";

test("S-053.2: the rare values of every type are the same twice on one server, and a field that saves none is untested", async () => {
  const folder = await appWith({
    "schema/shop.json": schema("shop", [field("code", "string", { max: 20, required: true, unique: true })]),
    "schema/ticket.json": schema("ticket", [
      field("shop", "relation", { target: "shop", required: true }),
      field("body", "text"),
      field("size", "integer"),
      field("ratio", "float"),
      field("large", "bigint"),
      field("exact", "decimal", { precision: 12, scale: 4 }),
      field("urgent", "boolean"),
      field("kind", "enum", { options: ["b", "a"] }),
      field("day", "date"),
      field("hour", "time"),
      field("moment", "datetime"),
      field("visit", "zonedDatetime"),
      field("shift", "period"),
      field("fee", "money"),
      { id: "fld_number", name: "number", type: "number", unique: true },
    ]),
    "schema/draft.json": schema("draft", [field("title", "boolean")]),
    "hooks/draft.ts": `import { defineHook, refuse } from "@unpublished/sdk";
      export const closed = defineHook("app.closed", { on: "draft.create", at: "before", run: () => refuse("No drafts.") });`,
  });
  const { problems, untested, tried } = await checkConformance(folder);
  assert.deepEqual(problems, []);
  // Both servers refuse every draft in the same way, which is no difference. And the app has no tests of its own.
  assert.deepEqual(untested, [
    { owner: "app", name: "draft.title", why: "rare values: no record could be saved: action.refused" },
    { owner: "app", name: "the author's tests", why: "there is no file that ends in .test.ts or .test.js" },
  ]);
  assert.equal(tried.collections, 2);
  assert.deepEqual(await databasesOfTheKit(), []);
});
