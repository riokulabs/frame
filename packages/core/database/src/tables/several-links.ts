// The table with the links of a relation to several records. Each such field has one, so that the server itself keeps every
// link inside its workspace.
import { createHash } from "node:crypto";
import { type Collection, columnNames, type Field, type Ref } from "@unpublished/schema";
import { type Column, id, type StoredNames } from "./columns.ts";
import { key, type Table } from "./keys.ts";

/** The hash is made with both whole names, so cutting the first lets no two names clash. */
function linkTableName(table: string, column: string): string {
  const hash = createHash("sha256")
    .update(JSON.stringify(["many", table, column]))
    .digest("hex");
  return `sys_many_${table.slice(0, 40)}_${hash.slice(0, 10)}`;
}

export const isLinkTableName = (name: string): boolean => /^sys_many_.+_[0-9a-f]{10}$/.test(name);

export const isSeveralLinks = (field: Field): field is Extract<Field, { type: "relation"; many: true }> =>
  field.type === "relation" && "many" in field;

/** `table` is the name of the one with the records, and `tableOf` gives that of another collection. */
export function linkTablesOf(
  { owner, id: collection, fields }: Collection,
  table: string,
  tableOf: (collection: Ref) => string,
  names: StoredNames,
): Table[] {
  return fields.filter(isSeveralLinks).map((field) => {
    const ref: Ref = { owner: field.owner, id: field.id };
    const first = names({ owner, id: collection }, ref) ?? field.name;
    // As the column would be called if the field had one link.
    const [column = first] = columnNames({ ...ref, name: first, type: "relation" });
    const name = linkTableName(table, column.replace(/_id$/, ""));
    const columns: Column[] = [
      { name: "workspace_id", ...id, required: true },
      { name: "record", ...id, required: true },
      { name: "target", field: ref, ...id, required: true },
    ];
    return {
      name,
      collection: { owner, id: collection },
      links: ref,
      columns,
      keys: [
        key("pk", name, ["workspace_id", "record", "target"]),
        key("ix", name, ["workspace_id", "target", "record"]),
        key("fk", name, ["workspace_id", "record"], table),
        key("fk", name, ["workspace_id", "target"], tableOf(field.target)),
      ],
    };
  });
}
