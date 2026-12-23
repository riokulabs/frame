// The door of this folder: one model from all schema files (RFC 13 rules 33 to 71).
import type { Model } from "../model.ts";
import type { SchemaProblem } from "../problem.ts";
import { frozen, type SchemaVersion } from "../version.ts";
import { buildModel } from "./build.ts";
import { filesOf, targetsIn } from "./collection-file.ts";
import { problemsFrom } from "./found.ts";
import { checkReferences } from "./references.ts";

export type MergeOutcome = { readonly warnings: readonly SchemaProblem[] } & (
  | { readonly ok: true; readonly model: Model }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] }
);

/** Gives the model of an app without plugins, or every problem between its files. It uses nothing but `app`. */
export function mergeSchema(app: SchemaVersion): MergeOutcome {
  const files = filesOf("app", app);
  const targets = targetsIn(files);
  const found = checkReferences(files, targets);
  return found.length > 0
    ? { ok: false, problems: problemsFrom(found), warnings: [] }
    : { ok: true, model: frozen(buildModel(files, targets)), warnings: [] };
}
