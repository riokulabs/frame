// The steps of a migration, made anew for the engine in use whenever it runs (RFC 19 rules 1 to 8, 13 and 47).
import type { Json } from "@unpublished/contracts";
import type { Ref } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import type { Change, Migration, Stored } from "../plan/plan.ts";
import { entriesAnew, entriesGone, type TakeEntry } from "../plan/plan.ts";
import {
  type Column,
  createStatements,
  type DatabaseProblem,
  type Key,
  type StoredNames,
  type Table,
} from "../tables/tables.ts";
import { has, isIndexOf, notYetUnique, type Pair, pairsOf } from "./pairs.ts";
import * as sql from "./sql.ts";
import { isSame, storedTables } from "./stored-tables.ts";

/**
 * In it stands what the run has saved last in each field that code worked out. It is there until the migration is contracted. The
 * name of a field never ends with `_`, so no column of the app can be this one.
 */
export const byCodeColumn = "sys_by_code_";

/** The journal keeps `name`, so it stays the same in every version of the framework. */
export type Step = { readonly name: string } & (
  | { readonly kind: "sql"; readonly sql: sql.Sql; readonly about?: About; readonly removal?: Change }
  | { readonly kind: "find"; readonly column: string; readonly sql: string } // workspace and ID of who breaks a rule
  | { readonly kind: "fill"; readonly table: string; readonly column: string; readonly task: Fill }
  | { readonly kind: "take"; readonly table: string; readonly task: TakeEntry }
  | { readonly kind: "work-out"; readonly table: string; readonly collection: Ref }
  | { readonly kind: "give-back"; readonly task: TakeEntry }
  | { readonly kind: "forget"; readonly collection: Ref; readonly field?: Ref }
);
/** What has to be there, or gone, after the step. A step without it can be done twice. */
export type About = { readonly table: Table } & (
  | { readonly does: "make-table" }
  | { readonly does: "add-column" | "require"; readonly name: string }
  | { readonly does: "add-index" | "drop-index" | "add-foreign-key" | "drop-foreign-key"; readonly key: Key }
);
export interface Fill {
  readonly collection: Ref;
  readonly field: Ref;
  readonly value: Json;
}
export type Steps =
  | { readonly ok: true; readonly expand: readonly Step[]; readonly contract: readonly Step[] }
  | { readonly ok: false; readonly problems: readonly DatabaseProblem[] };

type Stage = (engine: Engine, pair: Pair, table: Table, migration: Migration) => readonly Step[];

/** `before` is the migration before this one. What its file says in `runs` and `cost` decides nothing here. */
export function stepsOf(engine: Engine, before: Stored, migration: Migration, names: StoredNames): Steps {
  const { model } = migration;
  const old = storedTables(engine, before, model, names);
  const next = storedTables(engine, migration, model, names);
  const middle = storedTables(engine, migration, model, names, notYetUnique(before));
  if (!old.ok || !next.ok || !middle.ok) {
    return { ok: false, problems: [old, next.ok ? middle : next].flatMap((one) => (one.ok ? [] : one.problems)) };
  }
  const pairs = pairsOf([old.tables, middle.tables, next.tables], before);
  const run = (stages: readonly Stage[]) =>
    stages.flatMap((stage) =>
      pairs.flatMap((pair) => {
        const table = pair.next ?? pair.old;
        return table === undefined ? [] : stage(engine, pair, table, migration);
      }),
    );
  return { ok: true, expand: run(expanding), contract: run(contracting) };
}

const of = (table: Table, { name }: Pick<Column, "name">) => `${table.name}.${name}`;
const step = (name: string, text: sql.Sql, about?: About) =>
  ({ name, kind: "sql", sql: text, ...(about === undefined ? {} : { about }) }) as const;
const find = (name: string, on: Table, column = "", text = "") =>
  ({ name, kind: "find", column: `${on.name}.${column}`, sql: text }) as const;
const added = ({ old, next }: Pair, ...kinds: Key["kind"][]): Key[] =>
  (next?.keys ?? []).filter(({ name, kind }) => kinds.includes(kind) && !old?.keys.some((key) => key.name === name));
const gone = ({ old, next }: Pair, ...kinds: Key["kind"][]): Key[] =>
  (old?.keys ?? []).filter(({ name, kind }) => kinds.includes(kind) && !next?.keys.some((key) => key.name === name));

// Expanding

const createTable: Stage = (engine, { old, next }) => {
  if (old !== undefined || next === undefined) {
    return [];
  }
  const alone = { ...next, keys: next.keys.filter(({ kind }) => kind !== "fk") };
  return [step(`create-table ${next.name}`, createStatements(engine, [alone]), { does: "make-table", table: next })];
};

/** Folded forms go with their record as long as their table is there, and keep nobody from deleting it. */
const dropForeignKeys: Stage = (engine, pair, table) =>
  (pair.isFolded ? [] : gone(pair, "fk")).map((key) =>
    step(`drop-foreign-key ${key.name}`, sql.dropKeyToOther(engine, table, key), {
      does: "drop-foreign-key",
      table,
      key,
    }),
  );

/** Whether code of the migration works out this field. */
const isByCode = ({ code }: Migration, { collection }: Pair, { field }: Column): boolean =>
  code?.fields.some((one) => isSame(one.collection, collection) && isSame(one.field, field)) === true;

const addColumns: Stage = (engine, { old, during }, table) =>
  old === undefined
    ? []
    : during
        .filter((column) => !has(old, column))
        .map((column) =>
          step(`add-column ${of(table, column)}`, sql.addColumn(engine, table, column), {
            does: "add-column",
            table,
            name: column.name,
          }),
        );

/** For what the run has saved in each field that code works out. An earlier migration can have added it. */
const addByCode: Stage = (engine, pair, table, { code }) => {
  const { collection, isFolded, links, old } = pair;
  const isRead = code?.fields.some((one) => isSame(one.collection, collection)) === true;
  if (!isRead || isFolded || links !== undefined || old === undefined) {
    return [];
  }
  const type = engine === "postgres" ? "jsonb" : "json";
  const column: Column = { name: byCodeColumn, form: "json", type, required: false };
  return [
    step(`add-column ${of(table, column)}`, sql.addColumn(engine, table, column), {
      does: "add-column",
      table,
      name: byCodeColumn,
    }),
  ];
};

/**
 * One that code works out gets its default only while contracting. Otherwise the server would fill it in each record of the older
 * release, and nobody could tell that from what a person entered.
 */
const setDefaults: Stage = (engine, pair, table, migration) =>
  pair.old === undefined
    ? []
    : pair.during.flatMap((column) => {
        const { old } = pair;
        if (old === undefined || isByCode(migration, pair, column)) {
          return [];
        }
        const was = old.columns.find(({ name }) => name === column.name);
        const isRequired = was?.required === true;
        // MariaDB takes both at once in `allowEmpty`, and in between nobody could leave the column out.
        const isLater = isRequired && !column.required && column.default === undefined;
        return was?.default === column.default || isLater
          ? []
          : [step(`set-default ${of(table, column)}`, sql.setDefault(engine, table, column))];
      });

const allowEmpty: Stage = (engine, { old, during }, table) =>
  during
    .filter(({ name, required }) => !required && old?.columns.some((was) => was.name === name && was.required))
    .map((column) => step(`allow-empty ${of(table, column)}`, sql.allowEmpty(engine, table, column)));

const addIndexes: Stage = (engine, pair, table, migration) => {
  const lasting = pair.old === undefined ? [] : added(pair, "ix").filter((key) => !isReplacement(pair, key, migration));
  return [...lasting, ...pair.passing].map((key) =>
    step(`add-index ${key.name}`, sql.addIndex(engine, table, key), { does: "add-index", table, key }),
  );
};

/** Whether the field is still there, and only not unique any more. */
const isLoosened = ({ next }: Pair, { kind, columns }: Key) =>
  kind === "uq" && next !== undefined && columns.every((name) => has(next, { name }));

const dropUnique: Stage = (engine, pair, table) =>
  gone(pair, "uq")
    .filter((key) => isLoosened(pair, key))
    .map((key) =>
      step(`drop-index ${key.name}`, sql.dropIndex(engine, table, key), { does: "drop-index", table, key }),
    );

/** A plugin that comes back gets those that it had only while contracting. */
const isBack = ({ wasHidden }: Pair, { columns: [, name = ""] }: Key) => wasHidden.has(name);

const addForeignKeys: Stage = (engine, pair, table) =>
  added(pair, "fk")
    .filter((key) => !isBack(pair, key))
    .map((key) =>
      step(`add-foreign-key ${key.name}`, sql.addKeyToOther(engine, table, key), {
        does: "add-foreign-key",
        table,
        key,
      }),
    );

/** Whoever writes a value writes its folded form too, so that is no step of its own. */
const fill: Stage = (_engine, { collection, next, isFolded }, table, { changes }) =>
  (isFolded ? [] : changes).flatMap(({ collection: ref, field, change, to, fill: value }) => {
    const isFilled = change === "require" && to === true && value !== undefined && isSame(ref, collection);
    const column = next?.columns.find((one) => one.field !== undefined && isSame(one.field, field));
    return !isFilled || field === undefined || column === undefined
      ? []
      : [
          {
            ...({ name: `fill ${of(table, column)}`, kind: "fill", table: table.name, column: column.name } as const),
            task: { collection, field, value },
          },
        ];
  });

/** The name has the code in it, so that a corrected one begins anew. */
const workOut: Stage = (_engine, { collection, isFolded, links, old }, table, { code }) =>
  old === undefined ||
  isFolded ||
  links !== undefined ||
  !code?.fields.some((one) => isSame(one.collection, collection))
    ? []
    : [{ name: `work-out ${table.name} ${code.hash.slice(-12)}`, kind: "work-out", table: table.name, collection }];

/** After the filling, because an entry can name a field that comes with it. */
const take: Stage = (_engine, { collection, next, isFolded }, _table, migration) =>
  isFolded || next === undefined
    ? []
    : entriesAnew(migration)
        .filter((one) => isSame(one.collection, collection))
        .map((task) => ({
          name: `fill taken ${task.collection.owner}.${task.entry}`,
          kind: "take",
          table: next.name,
          task,
        }));

/** Last of all: until then, the older release can still be used, and counts with these rows. */
const giveBack: Stage = (_engine, { collection, isFolded }, _table, migration) =>
  isFolded
    ? []
    : entriesGone(migration)
        .filter((one) => isSame(one.collection, collection))
        .map((task) => ({ name: `remove-taken ${task.collection.owner}.${task.entry}`, kind: "give-back", task }));

const expanding: readonly Stage[] = [
  ...[createTable, dropForeignKeys, addColumns, addByCode, setDefaults, allowEmpty],
  ...[addIndexes, dropUnique, addForeignKeys, fill, workOut, take],
];

// Contracting. All counting comes before the first step that changes a table, and what removes comes last (rule 47).

const stricter = ({ old, next }: Pair): Column[] =>
  old === undefined || next === undefined
    ? []
    : next.columns.filter(({ name, required }) => {
        const was = old.columns.find((column) => column.name === name);
        return required && was?.required !== true;
      });
const back = (pair: Pair) => added(pair, "fk").filter((key) => isBack(pair, key));
const newlyUnique = (pair: Pair) => (pair.old === undefined ? [] : added(pair, "uq"));

const findAll: Stage = (engine, pair, on) => [
  ...stricter(pair).map((one) => find(`find-empty ${of(on, one)}`, on, one.name, sql.findEmpty(engine, on, one))),
  ...newlyUnique(pair).map((k) => find(`find-repeated ${k.name}`, on, k.columns[1], sql.findRepeated(engine, on, k))),
  ...back(pair).map((key) => find(`find-broken ${key.name}`, on, key.columns[1], sql.findBroken(engine, on, key))),
];

const requireColumns: Stage = (engine, pair, table) =>
  stricter(pair).map((column) =>
    step(`require ${of(table, column)}`, sql.requireColumn(engine, table, column), {
      does: "require",
      table,
      name: column.name,
    }),
  );

const addUnique: Stage = (engine, pair, table) =>
  newlyUnique(pair).map((key) =>
    step(`add-index ${key.name}`, sql.addIndex(engine, table, key), { does: "add-index", table, key }),
  );

const addKeysBack: Stage = (engine, pair, table) =>
  back(pair).map((key) =>
    step(`add-foreign-key ${key.name}`, sql.addKeyToOther(engine, table, key), { does: "add-foreign-key", table, key }),
  );

const isOwnIndex = ({ columns }: Key) => columns.length === 3 && columns[2] === "id";

/** A relation gets an index of its own when the listed one that began with it goes (rule 13). */
function isReplacement({ collection, old, isFolded }: Pair, key: Key, { changes }: Migration): boolean {
  const [, name = ""] = key.columns;
  const column = old?.columns.find((one) => one.name === name);
  if (isFolded || column?.field === undefined || !isOwnIndex(key)) {
    return false;
  }
  const relation = column.field;
  const isListed = changes.some(
    ({ change, collection: ref, field, to }) =>
      change === "add" && field === undefined && isSame(ref, collection) && isIndexOf(relation, to),
  );
  const wasUnique = old?.keys.some(({ kind, columns }) => kind === "uq" && columns[1] === name);
  return !isListed && !wasUnique;
}

const addReplacements: Stage = (engine, pair, table, migration) =>
  added(pair, "ix")
    .filter((key) => isReplacement(pair, key, migration))
    .map((key) => step(`add-index ${key.name}`, sql.addIndex(engine, table, key), { does: "add-index", table, key }));

const isRemoved = ({ next }: Pair) => next === undefined;
const goneColumns = ({ old, next }: Pair): Column[] =>
  old === undefined || next === undefined ? [] : old.columns.filter((column) => !has(next, column));

const forget: Stage = (_engine, pair, table, migration) => {
  const { collection, isFolded, links: field } = pair;
  if (isFolded) {
    return [];
  }
  if (field !== undefined) {
    // With the whole collection, its own table says so.
    return isRemoved(pair) && findRemoval(migration, collection) === undefined
      ? [{ name: `forget ${table.name}`, kind: "forget", collection, field }]
      : [];
  }
  const once = goneColumns(pair).filter(
    ({ field }, index, all) => all.findIndex((other) => isSame(other.field, field)) === index,
  );
  return [
    ...(isRemoved(pair) ? [{ name: `forget ${table.name}`, kind: "forget", collection } as const] : []),
    ...once.flatMap(({ name, field }) =>
      field === undefined
        ? []
        : [{ name: `forget ${of(table, { name })}`, kind: "forget", collection, field } as const],
    ),
  ];
};

const dropIndexes: Stage = (engine, pair, table) => {
  const last = pair.next === undefined ? [] : gone(pair, "ix", "uq").filter((key) => !isLoosened(pair, key));
  return [...last, ...pair.passing].map((key) =>
    step(`drop-index ${key.name}`, sql.dropIndex(engine, table, key), { does: "drop-index", table, key }),
  );
};

const findRemoval = ({ changes }: Migration, collection: Ref, field?: Ref): Change | undefined =>
  changes.find(
    (one) =>
      one.change === "remove" &&
      one.part === undefined &&
      isSame(one.collection, collection) &&
      isSame(one.field, field),
  );

/** The journal keeps it with its yes. Reading the history made sure that there is one. */
function removalOf(migration: Migration, collection: Ref, field?: Ref): Change {
  const found = findRemoval(migration, collection, field);
  if (found === undefined) {
    throw new Error(`The migration removes ${(field ?? collection).id}, and its list of changes does not say so.`);
  }
  return found;
}

const dropColumns: Stage = (engine, pair, table, migration) =>
  goneColumns(pair).map((column) => ({
    ...step(`drop-column ${of(table, column)}`, sql.dropColumn(engine, table, column)),
    removal: removalOf(migration, pair.collection, column.field),
  }));

/** Folded forms go with their collection, and before it, or with its last text. Links go with their collection or their field. */
const dropTables =
  (isBeside: boolean): Stage =>
  (engine, pair, table, migration) => {
    if (!isRemoved(pair) || (pair.isFolded || pair.links !== undefined) !== isBeside) {
      return [];
    }
    const own = isBeside ? table.columns.find(({ field }) => field !== undefined)?.field : undefined;
    const removal = findRemoval(migration, pair.collection) ?? removalOf(migration, pair.collection, own);
    return [{ ...step(`drop-table ${table.name}`, sql.dropTable(engine, table)), removal }];
  };

const contracting: readonly Stage[] = [
  ...[fill, take, findAll, requireColumns, addUnique, addKeysBack, addReplacements],
  ...[forget, dropIndexes, dropColumns, dropTables(true), dropTables(false), giveBack],
];
