// A copy of the framework in which one of two setups gets statements with mistakes, each for one field alone.
import { join } from "node:path";
import { replace, reportOfCopy } from "../../support/copy.ts";
import { appWith, type field, schema } from "./rare-app.ts";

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

/** What the copy finds in an app with these fields, by the place of each. */
export async function foundIn(...fields: readonly ReturnType<typeof field>[]) {
  const folder = await appWith({ "schema/ticket.json": schema("ticket", [...fields]) });
  const { result, problems } = await reportOfCopy("checkConformance", folder, withMistakes);
  return { result, found: problems.map((problem) => ["thing" in problem && problem.thing, ...problem.where]) };
}
