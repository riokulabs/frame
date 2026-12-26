// What an app can write already, and what nothing does with it yet. Without a word, somebody would believe that it works.
// Each part goes as soon as it is built.
import { jobHasRole } from "@unpublished/actions";
import { type LoadedApp, safeText } from "@unpublished/contracts";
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

/**
 * A job with rights of its own would read each record that its input names, also one that is hidden from whoever caused it.
 * This goes as soon as `later` looks up these IDs with the rights of the code that calls it.
 */
export function hiddenRecordsNotYet(
  { jobs }: Pick<Catalog, "jobs">,
  own: OwnCode,
  { plugins, holdsSecret }: Pick<LoadedApp, "plugins" | "holdsSecret">,
): readonly JobProblem[] {
  const shown = (name: string) => (holdsSecret(name) ? "whose name contains a secret" : safeText(name));
  const placeOf = (owner: string, name: string) => {
    const file = own.entries.find((entry) => entry.kind === "job" && entry.name === name)?.file;
    const from = plugins.find(({ key }) => key === owner)?.name;
    return `${owner === "app" ? safeText(file ?? owner) : `${safeText(owner)} (${safeText(from ?? owner)})`}: ${shown(name)}: input`;
  };
  return [...jobs.values()]
    .filter(({ name, input }) => jobHasRole(jobs, name) && Object.values(input).some(({ type }) => type === "id"))
    .map(({ owner, name }) => ({
      code: "job.invalid_definition",
      message: `The job ${shown(name)} runs with a role and takes an ID. That is not possible yet: it could read a record that is hidden from whoever caused it.`,
      where: [placeOf(owner, name)],
      fix:
        owner === "app"
          ? "take runsAs out until it is, or the ID. A plain text in its place is not looked up either, now or later."
          : "tell the author of the plugin, or take the plugin out. A plain text in place of the ID is not looked up either.",
    }));
}
