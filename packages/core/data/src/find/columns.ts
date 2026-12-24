import type { Part } from "@unpublished/conditions";
import { type Column, systemNames, type Table } from "@unpublished/database";

/** The columns of a field, in their order. */
export function columnsOf({ columns }: Table, part: Part): readonly Column[] {
  if ("system" in part) {
    return columns.filter(({ name }) => name === systemNames[part.system]);
  }
  const { owner, id } = "currencyOf" in part ? part.currencyOf : part;
  return columns.filter(({ field }) => field?.owner === owner && field.id === id);
}
