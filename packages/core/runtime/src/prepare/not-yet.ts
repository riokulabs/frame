// What an app can write already, and what nothing does with it yet. Without a word, somebody would believe that it works.
// Each part goes as soon as it is built.
import { safeText } from "@unpublished/contracts";
import type { Model, PluginSchema, SchemaProblem, SchemaVersion } from "@unpublished/schema";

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
