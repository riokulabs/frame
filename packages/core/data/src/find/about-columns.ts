import { type Plain, plainOf } from "@unpublished/conditions";
import { fieldsOf } from "./names.ts";
import type { Unlimited } from "./statement.ts";

/** Of the record itself. For related records and for folded texts, another table is asked, and that would be from before a wait. */
export function isAboutColumns(plain: Plain): boolean {
  if ("and" in plain || "or" in plain) {
    return ("and" in plain ? plain.and : plain.or).every(isAboutColumns);
  }
  return "isMissing" in plain || ("field" in plain && plain.folded !== true);
}

/** Whether the statement reads no other table. For a relation, it also asks whether the target is there and may be read. */
export function readsOneTable(listed: Unlimited): boolean {
  const { rule, where, readable, sort } = listed;
  const grants = rule.sides.flatMap(({ parts }) => parts.map(({ before }) => before));
  return (
    [rule.where, ...grants, ...(where === undefined ? [] : [plainOf(where, readable)])].every(isAboutColumns) &&
    fieldsOf(listed).every(({ field }) => field?.type !== "relation") &&
    sort.every(({ over }) => over === undefined)
  );
}
