// The table with the folded forms of the short texts of a collection (RFC 28 rules 4 to 10).
import { createHash } from "node:crypto";
import { foldNumber } from "@unpublished/conditions";
import type { Collection } from "@unpublished/schema";
import { type Column, id } from "./columns.ts";
import { indexesOf, key, type Table } from "./keys.ts";

/** The hash is made with the whole name of the table, so cutting it lets no two names clash. */
export function foldTableName(table: string): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([`fold${foldNumber}`, table]))
    .digest("hex");
  return `sys_fold${foldNumber}_${table.slice(0, 40)}_${hash.slice(0, 10)}`;
}

/** Also that of a version with another number. */
export const isFoldTableName = (name: string): boolean => /^sys_fold\d+_.+_[0-9a-f]{10}$/.test(name);

/** Nothing for a collection without a `string`. `table` is the one with its records. */
export function foldTableOf({ fields, title, indexes }: Collection, table: Table): Table | undefined {
  const texts = table.columns.flatMap((column): Column[] => {
    const field = fields.find((one) => one.owner === column.field?.owner && one.id === column.field.id);
    return field?.type === "string" ? [{ ...column, required: false }] : [];
  });
  if (texts.length === 0) {
    return undefined;
  }
  const name = foldTableName(table.name);
  const own = title === undefined ? [] : [[{ field: title }]];
  const firsts = indexesOf([...own, ...indexes.map(([first]) => (first === undefined ? [] : [first]))], name, texts);
  return {
    name,
    collection: table.collection,
    folds: foldNumber,
    columns: [{ name: "workspace_id", ...id, required: true }, { name: "id", ...id, required: true }, ...texts],
    keys: [
      key("pk", name, ["workspace_id", "id"]),
      ...firsts.filter(({ columns: [, first] }) => texts.some((text) => text.name === first)),
      { ...key("fk", name, ["workspace_id", "id"], table.name), onDelete: "cascade" },
    ],
  };
}
