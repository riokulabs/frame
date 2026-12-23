// The tables that a model needs (RFC 17). Nothing here runs SQL.
import { type Collection, type Model, type Place, type Ref, tableName } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { type Column, columnsOf, memberColumns, type StoredNames } from "./columns.ts";

export type { Column, StoredNames } from "./columns.ts";

export interface Table {
  readonly name: string;
  readonly collection: Ref;
  readonly columns: readonly Column[];
}

export interface DatabaseProblem {
  readonly code: "database.unsupported_collection";
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export type TablesOutcome =
  | { readonly ok: true; readonly tables: readonly Table[] }
  | { readonly ok: false; readonly problems: readonly DatabaseProblem[] };

/** One table for each collection, and `sys_member`. `names` gives the first name of what was renamed. */
export function tablesOf(engine: Engine, model: Model, names: StoredNames = () => undefined): TablesOutcome {
  const problems = model.collections.flatMap(unsupportedIn);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const tables = model.collections.map((collection): Table => {
    const { owner, id } = collection;
    const name = names({ owner, id }) ?? collection.name;
    return {
      name: tableName({ ...collection, name }),
      collection: { owner, id },
      columns: columnsOf(engine, collection, names),
    };
  });
  const member: Table = {
    name: "sys_member",
    collection: { owner: "core", id: "col_member" },
    columns: memberColumns(engine),
  };
  return { ok: true, tables: [...tables, member] };
}

/** Rule 2. The model knows no files, so a place begins with the name of the collection. */
function unsupportedIn({ name, scope, fields }: Collection): DatabaseProblem[] {
  const code = "database.unsupported_collection";
  const ofScope: DatabaseProblem = {
    code,
    message: `The collection ${name} is global. The framework cannot make a table for a global collection yet.`,
    where: [{ place: `${name}: scope` }],
    fix: `Give ${name} the scope "workspace".`,
  };
  const ofFields = fields
    .filter((field) => field.type === "relation" && field.global)
    .map(
      (field) =>
        ({
          code,
          message: `The field ${field.name} of ${name} points to a global collection. The framework cannot store that yet.`,
          where: [{ place: `${name}: fields: ${field.name}: target` }],
          fix: 'Give the collection it points to the scope "workspace", or remove the field.',
        }) satisfies DatabaseProblem,
    );
  return scope === "global" ? [ofScope, ...ofFields] : ofFields;
}
