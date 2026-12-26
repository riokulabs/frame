// What an app can write already, and what nothing does with it yet. Without a word, somebody would believe that it works.
// Each part goes as soon as it is built.
import { safeText } from "@unpublished/contracts";
import type { Model, PluginSchema, SchemaProblem } from "@unpublished/schema";

/** What a plugin gives out: while it is off, nobody keeps what its records take, and somebody else could get the same. */
export function takesNotYet({ collections }: Model, plugins: readonly PluginSchema[]): readonly SchemaProblem[] {
  const files = plugins.flatMap(({ name: plugin, read }) =>
    read.ok ? read.version.files.map(({ file, content }) => ({ plugin, file, name: nameIn(content) })) : [],
  );
  return collections.flatMap(({ name, takes = [] }) => {
    const found = files.find((one) => one.name === name);
    if (takes.length === 0 || found === undefined) {
      return [];
    }
    const { plugin, file } = found;
    return [
      {
        code: "schema.invalid_value",
        message: `"takes" in a collection of a plugin is not possible yet: nobody keeps what ${safeText(name)} takes while the plugin is off.`,
        where: [{ plugin, file, place: "takes" }],
        fix: "take it out. Until then, an action can look whether something is free, but two requests at the same moment can both find it free.",
      },
    ];
  });
}
const nameIn = (content: unknown) =>
  typeof content === "object" && content !== null && "name" in content ? content.name : undefined;
