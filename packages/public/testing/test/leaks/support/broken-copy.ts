// What the leak test says of a copy of the framework in which a test breaks something.
import { join } from "node:path";
import type { TestReport } from "@unpublished/testing";
import { replace, reportOfCopy } from "../../support/copy.ts";
import { folderWith } from "../../support/folder.ts";

/** Takes the workspace out of the condition of each statement on tickets that begins like this. */
export const withoutWorkspace = (begin: string) => (database: string) => {
  const statement = "const { sql, parameters } = new compilers[engine]().compileQuery(tree, queryId);";
  replace(
    join(database, "transaction/to-sql.js"),
    statement,
    `const { sql: whole, parameters } = new compilers[engine]().compileQuery(tree, queryId);
     const isMeant = /^${begin}\\b/i.test(whole) && /^\\S+ (?:(?:.*? )?from )?["\`]ticket["\`]/i.test(whole);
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
          const tickets = ctx.data.ticket;
          if (!(await tickets.exists({ id: ticket }))) await tickets.create({ id: ticket, code: ctx.newId() });
          const { version } = await tickets.get(ticket);
          await tickets.update(ticket, { code: ctx.newId() }, { version });
          return {};
        } });`,
    "actions/retire.ts": `import { defineAction, text } from "@unpublished/sdk";
      export const retire = defineAction("ticket.retire", { summary: "Deletes a ticket with this ID, and makes it first", risk: "low",
        writes: ["ticket"], input: { ticket: text({ required: true }) }, output: {},
        async run(ctx, { ticket }) {
          if (!(await ctx.data.ticket.exists({ id: ticket }))) await ctx.data.ticket.create({ id: ticket, code: ctx.newId() });
          await ctx.data.ticket.delete(ticket);
          return {};
        } });`,
    "tests/samples.ts": `let count = 0;
      const sample = async ({ id, system }) => {
        count += 1;
        const ticket = await system.run("ticket.create", { code: [id, "sample", count].join() });
        return { input: { ticket: ticket.id } };
      };
      export default { "ticket.adopt": sample, "ticket.retire": sample };`,
  });

/** What the leak test of the copy says of an app without a leak. `breakIt` gets the folder of the built `database`. */
export const reportWith = async (breakIt: (database: string) => void): Promise<TestReport> =>
  reportOfCopy("checkLeaks", await app(), breakIt);
