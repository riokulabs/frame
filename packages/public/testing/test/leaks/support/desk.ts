// A small help desk whose actions a test chooses, and the leak test of it.
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { showTestReport, type TestReport } from "@unpublished/testing";
import { checkLeaksWithin } from "../../../src/leaks/check-leaks.ts";
import { folderWith, packages } from "../../support/folder.ts";

/** The code of one action. `kept` is a variable of the module, which all workspaces of a process share. */
export const action = (name: string, definition: string, code: string, input = "input", more = 'risk: "low"') => `
export const ${name.replace(".", "_")} = defineAction("${name}", { summary: "An action of a test", ${more},
  ${definition}, async run(ctx, ${input}) { ${code} } });`;

export interface Desk {
  readonly actions?: readonly string[];
  /** Stands before the actions. */
  readonly helpers?: string;
  readonly samples?: string;
  /** More of the app, by path. */
  readonly files?: Readonly<Record<string, unknown>>;
}

export async function deskWith({ actions = [], helpers = "", samples, files = {} }: Desk): Promise<string> {
  const folder = await folderWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: [] },
    "schema/ticket.json": {
      ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
      fields: [{ id: "fld_title", name: "title", type: "string", required: true, personal: false }],
    },
    ...(actions.length > 0 && {
      "actions/desk.ts": `import { boolean, defineAction, id, integer, text } from "@unpublished/sdk";
        ${helpers}
        const kept = {};
        ${actions.join("\n")}`,
    }),
    ...(samples !== undefined && { "tests/samples.ts": samples }),
    ...files,
  });
  symlinkSync(join(packages, "core/database"), join(folder, "node_modules/@unpublished/database"));
  return folder;
}

export const check = (folder: string, limitMs = 5_000): Promise<TestReport> =>
  checkLeaksWithin(folder, join(folder, "tests"), limitMs);

/** Each problem: its code, the action, and where the answers differ. */
export const foundIn = (report: TestReport) =>
  report.problems.map(({ code, message, where: [where = ""] }) => {
    const [, name = String(where)] = /actions\["([^"]+)"\]$/.exec(String(where)) ?? [];
    const [, at] = /^The answers differ at: (.*)$/m.exec(message) ?? [];
    return at === undefined ? [code, name] : [code, name, at];
  });
export const linesOf = (report: TestReport): readonly string[] => showTestReport(report).split("\n");
