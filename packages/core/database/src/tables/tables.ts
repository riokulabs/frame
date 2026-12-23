// The tables that a model needs (RFC 17). Nothing here runs SQL.
import {
  type Collection,
  columnNames,
  type Field,
  type Model,
  type Place,
  type Ref,
  tableName,
} from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { columnsOf, memberColumns, type StoredNames } from "./columns.ts";
import { indexCount, keysOf, memberKeys, type Table } from "./keys.ts";
import { accessTables, accountTables, savingTables } from "./system.ts";

export type { Column, StoredNames } from "./columns.ts";
export { addForeignKey, columnText, createIndex, createStatements, listed, literal, quoted } from "./create.ts";
export { type Key, keyOf, systemNames, type Table } from "./keys.ts";
export { keyName } from "./names.ts";

export interface DatabaseProblem {
  readonly code: "database.unsupported_collection" | "database.too_many_indexes" | "database.row_too_large";
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export type TablesOutcome =
  | { readonly ok: true; readonly tables: readonly Table[] }
  | { readonly ok: false; readonly problems: readonly DatabaseProblem[] };

const member = "sys_member";
/** MariaDB takes no more beside the primary key. */
export const maximumIndexes = 63;
/** With more, MariaDB creates the table and later refuses some of its records (rule 27). */
export const maximumWeight = 7900;
const weights: Partial<Record<Field["type"], number>> = {
  string: 41,
  text: 41,
  enum: 41,
  state: 41,
  zonedDatetime: 56,
};
const otherWeight = 24;

/** What the columns of these fields weigh in one table (rule 27). */
export const columnsWeight = (fields: readonly Field[]): number =>
  fields.reduce((sum, { type }) => sum + (weights[type] ?? otherWeight), 0);

/** One table for each collection, `sys_member`, and those that saving, access and accounts need. `names` gives the first name of what was renamed. */
export function tablesOf(engine: Engine, model: Model, names: StoredNames = () => undefined): TablesOutcome {
  const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);
  const tableNames = new Map(model.core.map((core): [string, string] => [refText(core), member]));
  for (const collection of model.collections) {
    const { owner, id } = collection;
    const name = names({ owner, id }) ?? collection.name;
    tableNames.set(refText(collection), tableName({ ...collection, name }));
  }
  const tableOf = (collection: Ref) => tableNames.get(refText(collection)) ?? "";

  const built = model.collections.map((collection) => {
    const { owner, id } = collection;
    const name = tableOf(collection);
    const columns = columnsOf(engine, collection, names);
    const table: Table = { name, collection: { owner, id }, columns, keys: keysOf(collection, name, columns, tableOf) };
    return {
      table,
      problems: [...unsupportedIn(collection), ...tooManyIn(collection, table), ...tooLargeIn(collection)],
    };
  });
  const problems = built.flatMap((one) => one.problems);
  const members: Table = {
    name: member,
    collection: { owner: "core", id: "col_member" },
    columns: memberColumns(engine),
    keys: memberKeys(member),
  };
  return problems.length > 0
    ? { ok: false, problems }
    : {
        ok: true,
        tables: [
          ...[...built.map((one) => one.table), members],
          ...[...savingTables(engine), ...accessTables(engine, member), ...accountTables(engine)],
        ],
      };
}

function tooManyIn({ name }: Collection, { keys }: Table): DatabaseProblem[] {
  const count = indexCount(keys);
  if (count <= maximumIndexes) {
    return [];
  }
  return [
    {
      code: "database.too_many_indexes",
      message:
        `The collection ${name} needs ${count} indexes, and a table has at most ${maximumIndexes}. ` +
        "Each relation, unique field and number needs one too.",
      where: [{ place: `${name}: indexes` }],
      fix: "Remove relations or indexes, or split the collection.",
    },
  ];
}

function tooLargeIn({ name, fields }: Collection): DatabaseProblem[] {
  const weight = columnsWeight(fields);
  if (weight <= maximumWeight) {
    return [];
  }
  return [
    {
      code: "database.row_too_large",
      message:
        `The fields of ${name} weigh ${weight}, and those of a table at most ${maximumWeight}. ` +
        `A field with text weighs 41, a zonedDatetime 56 and any other ${otherWeight}.`,
      where: [{ place: `${name}: fields` }],
      fix: "Move fields to a collection of their own.",
    },
  ];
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
  const withoutColumn = fields
    .filter((field) => columnNames(field).length === 0)
    .map(({ name: field, type }): DatabaseProblem => {
      const isFile = type === "file";
      return {
        code,
        message: `The field ${field} of ${name} ${isFile ? "holds files" : "points to several records"}. The framework cannot store that yet.`,
        where: [{ place: `${name}: fields: ${field}: ${isFile ? "type" : "many"}` }],
        fix: "Wait with this field, and remove it.",
      };
    });
  return [...(scope === "global" ? [ofScope] : []), ...ofFields, ...withoutColumn];
}
