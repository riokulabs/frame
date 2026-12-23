// The door of this folder: one model from all schema files (RFC 13 rules 33 to 71).
import type { Model } from "../model.ts";
import type { SchemaProblem } from "../problem.ts";
import { frozen, type SchemaVersion } from "../version.ts";
import { buildModel } from "./build.ts";
import { findClashes } from "./clashes.ts";
import { filesOf, targetsIn } from "./collection-file.ts";
import { compareFiles, problemsFrom } from "./found.ts";
import { checkPlugins, filesOfPlugins, type PluginSchema, problemsOfReading } from "./plugins.ts";
import { checkReferences } from "./references.ts";
import { findSizes, findWarnings } from "./sizes.ts";

export type { PluginSchema } from "./plugins.ts";

export type MergeOutcome = { readonly warnings: readonly SchemaProblem[] } & (
  | { readonly ok: true; readonly model: Model }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] }
);

/** Gives the model of an app with its plugins, or every problem between their files. It uses nothing but its input. */
export function mergeSchema(app: SchemaVersion, plugins: readonly PluginSchema[]): MergeOutcome {
  const unread = problemsOfReading(plugins);
  if (unread !== undefined) {
    return { ok: false, problems: unread, warnings: [] };
  }
  // In one order from the start, so that no message depends on how the files came (rule 57).
  const files = [...filesOf("app", app), ...filesOfPlugins(plugins)].sort(compareFiles);
  const targets = targetsIn(files);
  const found = [
    ...checkPlugins(files, plugins),
    ...findClashes(files),
    ...checkReferences(files, targets),
    ...findSizes(files),
  ];
  const warnings = problemsFrom(findWarnings(files));
  return found.length > 0
    ? { ok: false, problems: problemsFrom(found), warnings }
    : { ok: true, model: frozen(buildModel(files, targets)), warnings };
}
