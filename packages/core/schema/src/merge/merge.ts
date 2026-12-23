// The door of this folder: one model from all schema files (RFC 13 rules 33 to 71).
import type { Model } from "../model.ts";
import type { SchemaProblem } from "../problem.ts";
import { frozen, type SchemaVersion } from "../version.ts";
import { buildModel } from "./build.ts";
import { findClashes } from "./clashes.ts";
import { type CollectionFile, filesOf, type Targets, targetsIn } from "./collection-file.ts";
import { compareFiles, type Found, problemsFrom } from "./found.ts";
import { checkPlugins, filesOfPlugins, type PluginSchema, problemsOfReading } from "./plugins.ts";
import { checkReferences } from "./references.ts";
import { findSizes, findWarnings } from "./sizes.ts";
import { checkTaken } from "./takes.ts";

// What a check of a finished model needs too (rule 75).
export { buildModel } from "./build.ts";
export { type CollectionContent, type CollectionFile, member, type Target, targetsIn } from "./collection-file.ts";
export { type Found, problemsFrom } from "./found.ts";
export type { PluginSchema } from "./plugins.ts";
export { isSystemField } from "./references.ts";
export { fieldsWeight, mostFields, mostWeight } from "./sizes.ts";

export type MergeOutcome = { readonly warnings: readonly SchemaProblem[] } & (
  | { readonly ok: true; readonly model: Model }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] }
);

/** What is wrong between files that are right by themselves, whoever owns them. */
export const findBetween = (files: readonly CollectionFile[], targets: Targets): Found[] => [
  ...findClashes(files),
  ...checkReferences(files, targets),
  ...checkTaken(files, targets),
  ...findSizes(files),
];

/** Gives the model of an app with its plugins, or every problem between their files. It uses nothing but its input. */
export function mergeSchema(app: SchemaVersion, plugins: readonly PluginSchema[]): MergeOutcome {
  const unread = problemsOfReading(plugins);
  if (unread !== undefined) {
    return { ok: false, problems: unread, warnings: [] };
  }
  // In one order from the start, so that no message depends on how the files came (rule 57).
  const files = [...filesOf("app", app), ...filesOfPlugins(plugins)].sort(compareFiles);
  const targets = targetsIn(files);
  const found = [...checkPlugins(files, plugins), ...findBetween(files, targets)];
  const warnings = problemsFrom(findWarnings(files));
  return found.length > 0
    ? { ok: false, problems: problemsFrom(found), warnings }
    : { ok: true, model: frozen(buildModel(files, targets)), warnings };
}
