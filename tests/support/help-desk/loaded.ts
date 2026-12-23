// A record in memory, as the conditions of a right or a question look at it. For trying and for tests only.
import { type Item, type Loaded, loadedPart, type Part } from "@unpublished/conditions";
import type { Collection } from "@unpublished/schema";
import type { Kept } from "./help-desk.ts";

export const keyOf = (part: Part) => {
  const field = loadedPart(part);
  return "system" in field ? field.system : `${field.owner}.${field.id}`;
};
/** The names of its fields, by what `keyOf` gives. */
export const namesIn = ({ fields }: Collection) => new Map(fields.map((field) => [keyOf(field), field.name]));

export function loadedIn(collection: Collection): (record: Kept) => Loaded {
  const names = namesIn(collection);
  // A condition compares the ID of a state, and the memory keeps its name.
  const stateIds = new Map<string, string>(
    collection.fields.flatMap((field) =>
      field.type === "state" ? field.states.map(({ name, id }) => [`${keyOf(field)} ${name}`, id] as const) : [],
    ),
  );
  return (record) => ({
    value: (part) => {
      const key = keyOf(part);
      const value = record[names.get(key) ?? key] ?? null;
      return (stateIds.get(`${key} ${value}`) ?? value) as Item | null;
    },
    has: () => {
      throw new Error("The records in memory follow no relation.");
    },
  });
}
