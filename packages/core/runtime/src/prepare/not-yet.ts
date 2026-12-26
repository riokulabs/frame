// What an app can write already, and what nothing does with it yet. Without a word, somebody would believe that it works.
// Each part goes as soon as it is built.
import { type ActionProblem, type EntryProblem, type LoadedApp, safeText } from "@unpublished/contracts";
import type { JobProblem } from "@unpublished/jobs";
import type { Model, PluginSchema, SchemaProblem, SchemaVersion } from "@unpublished/schema";
import type { Catalog } from "./catalog.ts";
import type { OwnCode } from "./own-code.ts";

/** Two records could take the same thing. */
export function takesNotYet(
  { collections }: Model,
  own: Pick<SchemaVersion, "files">,
  plugins: readonly PluginSchema[],
): readonly SchemaProblem[] {
  const placeOf = (name: string) => {
    const inFiles = [
      { files: own.files, plugin: {} },
      ...plugins.map(({ name: plugin, read }) => ({ files: read.ok ? read.version.files : [], plugin: { plugin } })),
    ];
    for (const { files, plugin } of inFiles) {
      const found = files.find(({ content }) => nameIn(content) === name);
      if (found !== undefined) {
        return { ...plugin, file: found.file };
      }
    }
    return {};
  };
  return collections
    .filter(({ takes = [] }) => takes.length > 0)
    .map(({ name }) => ({
      code: "schema.invalid_value",
      message: `"takes" is not possible yet: two records of ${safeText(name)} could take the same thing.`,
      where: [{ ...placeOf(name), place: "takes" }],
      fix: "take it out. Until then, an action can look whether something is free, but two requests at the same moment can both find it free.",
    }));
}
const nameIn = (content: unknown) =>
  typeof content === "object" && content !== null && "name" in content ? content.name : undefined;

/** It would be saved and never run. */
export function laterNotYet(
  { jobs, actions, byRoute }: Pick<Catalog, "jobs" | "actions" | "byRoute">,
  own: OwnCode,
  { plugins, holdsSecret }: Pick<LoadedApp, "plugins" | "holdsSecret">,
): readonly (JobProblem | ActionProblem | EntryProblem)[] {
  const shown = (name: string) => (holdsSecret(name) ? "whose name contains a secret" : safeText(name));
  const placeOf = (kind: "job" | "action", owner: string, name: string) => {
    const file = own.entries.find((entry) => entry.kind === kind && entry.name === name)?.file;
    const from = plugins.find(({ key }) => key === owner)?.name;
    return [
      `${owner === "app" ? safeText(file ?? owner) : `${safeText(owner)} (${safeText(from ?? owner)})`}: ${shown(name)}`,
    ];
  };
  const ofJobs = [...jobs.values()].map(({ owner, name }) => ({
    code: "job.invalid_definition" as const,
    message: `The job ${shown(name)} would never run: work for later is not possible yet.`,
    where: placeOf("job", owner, name),
    fix: "take it out until it is.",
  }));
  const ofActions = actions.catalog
    .filter(({ later = [] }) => later.length > 0)
    .map(({ owner, name }) => {
      const about = {
        message: `The action ${shown(name)} enqueues work for later, which is not possible yet: it would be saved and never run.`,
        where: placeOf("action", owner, name),
        fix: 'take "later" out until it is.',
      };
      return byRoute.has(name)
        ? { code: "route.invalid" as const, ...about }
        : { code: "action.invalid_definition" as const, actions: holdsSecret(name) ? [] : [name], ...about };
    });
  return [...ofJobs, ...ofActions];
}
