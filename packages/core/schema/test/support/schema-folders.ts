// Folders with schema files for the tests, and what reading them gives in short.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { readSchema, type SchemaProblem } from "@unpublished/schema";

const root = mkdtempSync(join(tmpdir(), "schema-"));
after(() => rmSync(root, { recursive: true }));

let made = 0;
/** A new app with these files, each under its path from the app's folder. */
export function appWith(files: Record<string, string | Uint8Array>): string {
  const app = join(root, `app-${made++}`);
  mkdirSync(app);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(app, path)), { recursive: true });
    writeFileSync(join(app, path), text);
  }
  return app;
}

export const customer = {
  format: 1,
  id: "col_customer",
  name: "customer",
  plural: "customers",
  scope: "workspace",
  fields: [{ id: "fld_cu_nam", name: "name", type: "string", max: 100 }],
};
export const ticket = {
  format: 1,
  id: "col_ticket01",
  name: "ticket",
  plural: "tickets",
  scope: "workspace",
  fields: [
    { id: "fld_tk_sub", name: "subject", type: "string", max: 200 },
    { id: "fld_tk_pri", name: "priority", type: "enum", options: ["low", 'é "x"'] },
  ],
};
export const good = JSON.stringify(customer);
/** What reading a folder or one file gives. */
type Outcome = { readonly ok: true } | { readonly ok: false; readonly problems: readonly SchemaProblem[] };
/** Each problem as its code and its places, which have no plugin here. */
export const problemsOf = (outcome: Outcome) =>
  outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where.map((at) => [at.file, at.place])]);
export const problemsIn = async (files: Record<string, string | Uint8Array>) =>
  problemsOf(await readSchema(appWith(files)));
export const onlyMessage = (outcome: Outcome) =>
  outcome.ok ? undefined : outcome.problems.map(({ message }) => message).join();
