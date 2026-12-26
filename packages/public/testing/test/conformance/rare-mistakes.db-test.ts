// Whether the rare values find what a database does in another way (RFC 33 rules 32 and 34, S-053.2). Both setups are the same
// server. In a copy of the framework, the second one gets statements with mistakes, each for one field alone.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { replace, reportOfCopy } from "../support/copy.ts";
import { appWith, field, schema } from "./support/rare-app.ts";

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
