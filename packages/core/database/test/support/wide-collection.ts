// A collection with many fields, to find out how large a table can be.
import type { Collection, Field } from "@unpublished/schema";
import { app, collection } from "../fixtures/helpdesk-model.ts";

/** So many fields of each type. */
export type Counts = Partial<
  Record<"string" | "text" | "enum" | "state" | "integer" | "boolean" | "zonedDatetime", number>
>;

const settings = { required: false, unique: false } as const;
const ofType: Readonly<Record<string, object>> = {
  string: { ...settings, max: 512 },
  text: { required: false },
  enum: { ...settings, options: ["a"] },
  state: {
    initial: app("st_a"),
    states: [{ id: "st_a", name: "a", category: "active", effects: [] }],
    transitions: [],
  },
  boolean: { required: false },
};

/** Their names are the type and a number, such as `string0`. */
export function wideCollection(counts: Counts): Collection {
  const fields = Object.entries(counts).flatMap(([type, count]) =>
    Array.from({ length: count }, (_, index) => {
      const name = `${type.toLowerCase()}${index}`;
      return { ...app(`fld_${name}`), name, type, ...(ofType[type] ?? settings) } as Field;
    }),
  );
  return collection(app("col_wide"), "wide", fields);
}
