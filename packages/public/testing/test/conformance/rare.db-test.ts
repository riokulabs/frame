// Rare values are saved, read, compared, sorted and paged in a real app (RFC 33 rule 32, S-053.2). Both setups are the same
// server. In a copy of the framework, the second one gets statements with mistakes, each for one field alone.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkConformance } from "@unpublished/testing";
import { replace, reportOfCopy } from "../support/copy.ts";
import { folderWith, temporary } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

const file = join(temporary, "both.json");
writeFileSync(file, JSON.stringify([setup, setup]));
process.env["APP_TEST_SETUPS_FILE"] = file;

const field = (name: string, type: string, more: object = {}) => ({
  ...{ id: `fld_${name.toLowerCase()}`, name, type, required: false, personal: false, ...more },
});
const schema = (name: string, fields: readonly object[]) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", fields },
});
const appWith = (files: Readonly<Record<string, object | string>>) =>
  folderWith({ "package.json": { type: "module" }, "app.config.json": { app: "helpdesk", plugins: [] }, ...files });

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

/**
 * Each mistake is one that a database can make by its settings, here only for the field with its name. A list goes by the
 * folded form of a text, in which capitals do not count anyway, so another order is made by reading each text backwards.
 */
const withMistakes = (database: string) => {
  const statement = "const { sql, parameters } = new compilers[engine]().compileQuery(tree, queryId);";
  replace(
    join(database, "transaction/to-sql.js"),
    statement,
    `const { sql: right, parameters } = new compilers[engine]().compileQuery(tree, queryId);
     if (process.env.APP_TEST_SETUP === "2" && /["\`]ends["\`] = /.test(right)) process.exit(3);
     const column = (name) => "((?:[\\"\`]\\\\w+[\\"\`]\\\\.)?[\\"\`]" + name + "[\\"\`])";
     const value = "(\\\\$\\\\d+|\\\\?)";
     const sql = process.env.APP_TEST_SETUP !== "2" ? right : right
       .replace(new RegExp(column("capital") + " = " + value, "g"), "lower($1) = lower($2)")
       .replace(new RegExp(column("space") + " = " + value, "g"), "rtrim($1) = rtrim($2)")
       .replace(new RegExp("order by " + column("language"), "g"), "order by reverse($1)")
       .replace(new RegExp("(order by " + column("second") + "[^,]*, )" + column("id") + "( asc| desc)?", "g"),
         (_, before, _second, id, direction) => before + id + (direction === " desc" ? " asc" : " desc"));`,
  );
};

test("S-053.2: capitals, a space at the end, another order of texts and equal values without a second order are found", async () => {
  const folder = await appWith({
    "schema/ticket.json": schema("ticket", [
      field("ends", "integer"),
      ...["capital", "space", "language"].map((name) => field(name, "string", { max: 10 })),
      field("second", "integer"),
    ]),
  });
  const { result, problems } = await reportOfCopy("checkConformance", folder, withMistakes);
  assert.equal(result, "failed");
  // The first field ends the process on one server. The others go on there with the same IDs, so nothing else differs.
  assert.deepEqual(
    problems.map((problem) => ["thing" in problem && problem.thing, ...problem.where]),
    [
      ["Comparisons", 'app: collections["ticket"].fields["capital"]'],
      ["The rare values", 'app: collections["ticket"].fields["ends"]'],
      ["Sorting", 'app: collections["ticket"].fields["language"]'],
      ["Pages", 'app: collections["ticket"].fields["second"]'],
      ["Comparisons", 'app: collections["ticket"].fields["space"]'],
    ],
  );
});
