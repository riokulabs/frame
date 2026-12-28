// The tables that a model needs (RFC 17). Nothing here runs SQL.
import {
  type Collection,
  coreMember,
  type Field,
  type Model,
  type Place,
  type Ref,
  roomFor,
  tableName,
} from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { columnsOf, memberColumns, type StoredNames, withRoom } from "./columns.ts";
import { foldTableOf } from "./folds.ts";
import { indexCount, keysOf, memberKeys, type Table } from "./keys.ts";
import { isSeveralLinks, linkTablesOf } from "./several-links.ts";
import { accessTables, accountTables, directoryTables, jobTables, savingTables, workspaceTable } from "./system.ts";

export { type Column, comparedColumns, roomIn, type StoredNames, withRoom, withRoomFor } from "./columns.ts";
export {
  addForeignKey,
  columnText,
  createIndex,
  createStatements,
  listed,
  literal,
  partForLater,
  quoted,
  splitComment,
} from "./create.ts";
export { foldTableName, isFoldTableName } from "./folds.ts";
export { type Key, keyOf, systemNames, type Table } from "./keys.ts";
export { keyName } from "./names.ts";
export { isLinkTableName, isSeveralLinks } from "./several-links.ts";
export {
  accessForm,
  accountTables,
  changesByCommit,
  directoryTables,
  jobIndexes,
  schedulesByEnd,
  schedulesByTime,
  tokenKeyTable,
} from "./system.ts";

/** The tables of the history, and the column by which each is split into months. */
export const splitTables: readonly { readonly name: string; readonly column: string }[] = savingTables(
  "postgres",
).flatMap(({ name, splitBy }) => (splitBy === undefined ? [] : [{ name, column: splitBy }]));

export interface DatabaseProblem {
  readonly code:
    | "database.unsupported_collection"
    | "database.too_many_indexes"
    | "database.row_too_large"
    | "database.account_too_strong";
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export type TablesOutcome =
  | { readonly ok: true; readonly tables: readonly Table[] }
  | { readonly ok: false; readonly problems: readonly DatabaseProblem[] };

export const member = "sys_member";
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

/** MariaDB creates no table whose columns together are declared longer (rule 27). */
export const maximumLength = 65_535;
/** In bytes. */
const lengths: Partial<Record<Field["type"], number>> = {
  text: 11,
  enum: 258,
  state: 258,
  zonedDatetime: 274,
};
/** Each of the eight columns of rule 4 counts like a field of another type. */
const systemLength = 8 * otherWeight;

/** What the columns of these fields weigh in one table (rule 27). Several links have a table of their own. */
export const columnsWeight = (fields: readonly Field[]): number =>
  fields.filter(hasColumn).reduce((sum, { type }) => sum + (weights[type] ?? otherWeight), 0);
const hasColumn = (field: Field) => !isSeveralLinks(field);

/** How long these columns and those of the framework are declared together (rule 27). Each character of a text counts four bytes. */
export const columnsLength = (fields: readonly Field[]): number =>
  fields.filter(hasColumn).reduce((sum, field) => sum + lengthOf(field), systemLength);
const lengthOf = (field: Field): number =>
  field.type === "string" ? 4 * roomFor(field.max) + 2 : (lengths[field.type] ?? otherWeight);

/** One table for each collection, behind it that of its folded forms and those of its relations to several records, `sys_member`, and those that saving, access, accounts, jobs and workspaces need. `names` gives the first name of what was renamed. */
export function tablesOf(engine: Engine, model: Model, names: StoredNames = () => undefined): TablesOutcome {
  const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);
  const tableNames = new Map(model.core.map((core): [string, string] => [refText(core), member]));
  for (const collection of model.collections) {
    const { owner, id } = collection;
    const name = names({ owner, id }) ?? collection.name;
    tableNames.set(refText(collection), tableName({ ...collection, name }));
  }
  const tableOf = (collection: Ref) => tableNames.get(refText(collection)) ?? "";

  const built = model.collections.map((one) => {
    const collection = withRoom(one, names);
    const { owner, id } = collection;
    const name = tableOf(collection);
    const columns = columnsOf(engine, collection, names);
    const table: Table = { name, collection: { owner, id }, columns, keys: keysOf(collection, name, columns, tableOf) };
    const folds = foldTableOf(collection, table, names.hadText?.({ owner, id }));
    return {
      tables: [table, ...(folds === undefined ? [] : [folds]), ...linkTablesOf(collection, name, tableOf, names)],
      problems: [...unsupportedIn(collection), ...tooManyIn(collection, table), ...tooLargeIn(collection)],
    };
  });
  const problems = built.flatMap((one) => one.problems);
  const members: Table = {
    name: member,
    collection: { owner: coreMember.owner, id: coreMember.id },
    columns: memberColumns(engine),
    keys: memberKeys(member),
  };
  const folds = foldTableOf(coreMember, members);
  return problems.length > 0
    ? { ok: false, problems }
    : {
        ok: true,
        tables: [
          ...[...built.flatMap((one) => one.tables), members, ...(folds === undefined ? [] : [folds])],
          ...[...savingTables(engine), ...accessTables(engine, member), ...accountTables(engine)],
          ...[...jobTables(engine), ...directoryTables(engine), workspaceTable(engine)],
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
  const code = "database.row_too_large";
  const where = [{ place: `${name}: fields` }];
  const weight = columnsWeight(fields);
  const length = columnsLength(fields);
  const tooHeavy: DatabaseProblem[] = [
    {
      code,
      message:
        `The fields of ${name} weigh ${weight}, and those of a table at most ${maximumWeight}. ` +
        `A field with text weighs 41, a zonedDatetime 56 and any other ${otherWeight}.`,
      where,
      fix: "Move fields to a collection of their own.",
    },
  ];
  const tooLong: DatabaseProblem[] = [
    {
      code,
      message:
        `The columns of ${name} are ${length} bytes long, and those of a table at most ${maximumLength}. ` +
        `A string counts 258, 514, 1026 or 2050, by its "max", and a text ${lengths.text}.`,
      where,
      fix: 'Give strings a smaller "max", make long ones a text, or move fields to a collection of their own.',
    },
  ];
  return [...(weight > maximumWeight ? tooHeavy : []), ...(length > maximumLength ? tooLong : [])];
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
  const files = fields
    .filter(({ type }) => type === "file")
    .map(
      ({ name: field }): DatabaseProblem => ({
        code,
        message: `The field ${field} of ${name} holds files. The framework cannot store that yet.`,
        where: [{ place: `${name}: fields: ${field}: type` }],
        fix: "Wait with this field, and remove it.",
      }),
    );
  return [...(scope === "global" ? [ofScope] : []), ...ofFields, ...files];
}
