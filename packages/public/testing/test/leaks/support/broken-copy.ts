// A copy of the framework in which a test breaks something.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { TestReport } from "@unpublished/testing";
import { folderWith, packages, temporary } from "../../support/folder.ts";

const run = promisify(execFile);

/** The built packages, with their links among each other. */
function copied(): string {
  const root = mkdtempSync(join(temporary, "copy-"));
  const isNeeded = (path: string) =>
    !["src", "test", "README.md"].includes(basename(path)) || !path.includes("packages/");
  for (const kind of ["core", "public"]) {
    cpSync(join(packages, kind), join(root, "packages", kind), {
      ...{ recursive: true, verbatimSymlinks: true, filter: isNeeded },
    });
  }
  symlinkSync(join(packages, "../node_modules"), join(root, "node_modules"));
  return root;
}

export function replace(file: string, from: string, to: string): void {
  const text = readFileSync(file, "utf8");
  assert.equal(text.split(from).length, 2, `${file} has to have it once: ${from}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
}

/** Takes the workspace out of the condition of each statement on tickets that begins like this. */
export const withoutWorkspace = (begin: string) => (database: string) => {
  const statement = "const { sql, parameters } = new compilers[engine]().compileQuery(tree, queryId);";
  replace(
    join(database, "transaction/to-sql.js"),
    statement,
    `const { sql: whole, parameters } = new compilers[engine]().compileQuery(tree, queryId);
     const isMeant = /^${begin}\\b/i.test(whole) && /^\\S+ (?:.*? from )?["\`]ticket["\`]/i.test(whole);
     const sql = isMeant
       ? whole.replace(/(?:["\`]\\w+["\`]\\.)?["\`]workspace_id["\`] = (\\$\\d+|\\?)/gi, (_, value) =>
           value === "?" ? "? is not null" : value + "::uuid is not null")
       : whole;`,
  );
};
const app = () =>
  folderWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: [] },
    "schema/ticket.json": {
      ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
      fields: [{ id: "fld_code", name: "code", type: "string", required: true, personal: false, unique: true }],
    },
    // Two workspaces can have the same ID, so a change by the ID alone hits both.
    "actions/adopt.ts": `import { defineAction, text } from "@unpublished/sdk";
      export const adopt = defineAction("ticket.adopt", { summary: "Makes a ticket with this ID, or changes it", risk: "low",
        writes: ["ticket"], input: { ticket: text({ required: true }) }, output: {},
        async run(ctx, { ticket }) {
          const tickets = ctx.data("ticket");
          if (!(await tickets.exists({ id: ticket }))) await tickets.create({ id: ticket, code: ctx.newId() });
          const { version } = await tickets.get(ticket);
          await tickets.update(ticket, { code: ctx.newId() }, { version });
          return {};
        } });`,
    "tests/samples.ts": `let count = 0;
      export default {
        "ticket.adopt": async ({ id, system }) => {
          count += 1;
          const ticket = await system.run("ticket.create", { code: [id, "sample", count].join() });
          return { input: { ticket: ticket.id } };
        },
      };`,
  });

/** What the leak test of the copy says of an app without a leak. `breakIt` gets the folder of the built `database`. */
export async function reportWith(breakIt: (database: string) => void): Promise<TestReport> {
  const copy = copied();
  breakIt(join(copy, "packages/core/database/dist"));
  // A file of the copy, so that it loads the packages of the copy.
  const file = join(copy, "packages/public/testing/check.js");
  writeFileSync(
    file,
    `import { checkLeaks } from "./dist/index.js";
     process.stdout.write(JSON.stringify(await checkLeaks(process.argv[2])));`,
  );
  const { stdout } = await run(process.execPath, [file, await app()]);
  return JSON.parse(stdout);
}
