// Where the rows of a workspace differ, to see whether somebody else changed them (RFC 33 rules 39 and 44).
import { isDeepStrictEqual } from "node:util";
import type { Stored, StoredRow } from "../stored.ts";

/** Where it differs: the table, and the field if the row was there before and still is. No ID and no value. */
export function changedPlaces(before: Stored, after: Stored): readonly string[] {
  const places = new Set<string>();
  for (const [table, rows] of after) {
    const earlier = before.get(table) ?? new Map<string, StoredRow>();
    if ([...earlier.keys()].some((key) => !rows.has(key))) {
      places.add(table);
    }
    for (const [key, row] of rows) {
      const was = earlier.get(key);
      if (was === undefined) {
        places.add(table);
        continue;
      }
      for (const field of Object.keys(row).filter((name) => !isDeepStrictEqual(row[name], was[name]))) {
        places.add(`${table}.${field}`);
      }
    }
  }
  return [...places].sort();
}
