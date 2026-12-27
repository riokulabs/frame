// A plugin cannot have a relation to many records yet: neither in its own collection, nor added to one of somebody else.
import type { JsonPlace } from "@unpublished/contracts";
import type { AdditionFile, CollectionFile, FieldContent, Source } from "./collection-file.ts";
import type { Found } from "./found.ts";

const isRefused = (field: FieldContent) => field.type === "relation" && field.many === true;

export function checkSeveralLinks(files: readonly (CollectionFile | AdditionFile)[]): Found[] {
  const refused = (file: Source, place: JsonPlace): Found => ({
    ...{ code: "schema.invalid_value", where: [{ file, place }] },
    message: "true cannot stand here: in a plugin, a relation to many records is not yet possible.",
    fix: "take it out, or write false.",
  });
  return files
    .filter(({ owner }) => owner !== "app")
    .flatMap((file) =>
      file.content.fields.flatMap((field, index) =>
        isRefused(field) ? [refused(file, ["fields", index, "many"])] : [],
      ),
    );
}
