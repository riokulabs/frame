// What a plugin brings to the app, read once when its code is loaded. All that comes later uses this copy, so what was
// compared with the manifest is also what runs.
import { pluginKinds, type RegistryEntry } from "@unpublished/contracts";
import { type ExportedValue, entriesIn } from "../registry.ts";
import { ownEntry, storedList } from "./plugin-entries.ts";

/** Each had a list of its own once. Whoever still writes one would otherwise lose a guard without a word. */
export const oldLists = ["actions", "hooks", "jobs"] as const;

export interface Contributions {
  readonly entries: readonly RegistryEntry[];
  /** What belongs to no kind that a plugin may bring. */
  readonly others: readonly ExportedValue[];
}

/** What stands in `contributes`, as its author wrote it. Something that stands there twice is there once. */
export const contributed = (code: object): readonly unknown[] => [
  ...new Set(storedList(ownEntry(code, "contributes"))),
];

export const contributionsOf = (key: string, code: object): Contributions =>
  entriesIn(
    pluginKinds,
    key,
    contributed(code).map((value, index) => ({ file: `contributes[${index}]`, value: copyOf(value), original: value })),
  );

/**
 * A definition whose properties and lists its author cannot change any more, also those of a route in `written`. So the name
 * that is checked is also the one under which the function stands. Nothing for a proxy that throws.
 */
export function copyOf(definition: unknown): unknown {
  try {
    if (typeof definition !== "object" || definition === null || Array.isArray(definition)) {
      return definition;
    }
    const properties = Object.getOwnPropertyDescriptors(definition) as PropertyDescriptorMap;
    for (const property of Object.values(properties).filter(({ value }) => Array.isArray(value))) {
      property.value = Object.defineProperties([], Object.getOwnPropertyDescriptors(property.value));
    }
    if (properties["written"]?.value !== undefined) {
      properties["written"].value = copyOf(properties["written"].value);
    }
    return Object.create(Object.getPrototypeOf(definition), properties);
  } catch {
    return undefined;
  }
}
