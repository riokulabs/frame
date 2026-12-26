// What an app can write already, and what nothing does with it yet. Without a word, somebody would believe that it works.
// Each part goes as soon as it is built.
import { safeText } from "@unpublished/contracts";
import type { Model, PluginSchema, SchemaProblem, SchemaVersion } from "@unpublished/schema";

type Place = { readonly plugin?: string; readonly file?: string };

/** What of `takes` nothing holds to yet: two records could take the same thing. */
export function takesNotYet(
  { collections }: Model,
  own: Pick<SchemaVersion, "files">,
  plugins: readonly PluginSchema[],
): readonly SchemaProblem[] {
  const placeOf = (name: string): Place => {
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
  return collections.flatMap(({ name, takes = [] }) => {
    const place = placeOf(name);
    const problem = (what: string, at: string, message: string): SchemaProblem => ({
      code: "schema.invalid_value",
      message: `${what} is not possible yet: ${message}`,
      where: [{ ...place, place: at }],
      fix: "take it out. Until then, an action can look whether something is free, but two requests at the same moment can both find it free.",
    });
    if (place.plugin !== undefined && takes.length > 0) {
      return [
        problem(
          '"takes" in a collection of a plugin',
          "takes",
          `nobody keeps what ${safeText(name)} takes while the plugin is off.`,
        ),
      ];
    }
    return takes.flatMap((take, index) =>
      (["of", "amount", "value"] as const)
        .filter((key) => take[key] !== undefined)
        .map((key) =>
          problem(`"${key}" in "takes"`, `takes[${index}].${key}`, `${safeText(name)} would take all of the thing.`),
        ),
    );
  });
}
const nameIn = (content: unknown) =>
  typeof content === "object" && content !== null && "name" in content ? content.name : undefined;
