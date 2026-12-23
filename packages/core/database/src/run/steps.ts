// The steps of a migration, made anew for the engine in use whenever it runs (RFC 19 rules 1 to 8, 13 and 47).
import type { Json } from "@unpublished/contracts";
import type { Ref } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import type { Change, Migration, Stored } from "../plan/plan.ts";
import {
  type Column,
  createStatements,
  type DatabaseProblem,
  type Key,
  type StoredNames,
  type Table,
  tablesOf,
} from "../tables/tables.ts";
import { has, isSame, notYetUnique, type Pair, pairsOf } from "./pairs.ts";
import * as sql from "./sql.ts";

/** The journal keeps `name`, so it stays the same in every version of the framework. */
export type Step = { readonly name: string } & (
  | { readonly kind: "sql"; readonly sql: sql.Sql; readonly about?: About; readonly removal?: Change }
  | { readonly kind: "find"; readonly sql: string } // the workspace and ID of each record that breaks a rule
  | { readonly kind: "fill"; readonly table: string; readonly column: string; readonly task: Fill }
  | { readonly kind: "forget"; readonly collection: Ref; readonly field?: Ref }
);
/** What has to be there, or gone, after the step. A step without it can be done twice. */
export type About = { readonly table: Table } & (
  | { readonly does: "make-table" }
  | { readonly does: "add-column"; readonly name: string }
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
  const { model, hidden } = migration;
  const old = tablesOf(engine, { ...model, collections: [...before.model.collections, ...before.hidden] }, names);
  const next = tablesOf(engine, model, names);
  const middle = tablesOf(engine, { ...model, collections: notYetUnique(model.collections, before) }, names);
  if (!old.ok || !next.ok || !middle.ok) {
    return { ok: false, problems: [old, next.ok ? middle : next].flatMap((one) => (one.ok ? [] : one.problems)) };
  }
  const pairs = pairsOf([old.tables, middle.tables, next.tables], before.hidden, hidden);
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
const find = (name: string, text: string): Step => ({ name, kind: "find", sql: text });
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

const setDefaults: Stage = (engine, { old, during }, table) =>
  old === undefined
    ? []
    : during.flatMap((column) => {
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
const isBack = ({ old, wasHidden }: Pair, { columns: [, name = ""] }: Key) =>
  wasHidden && old !== undefined && has(old, { name });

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

const expanding: readonly Stage[] = [
  ...[createTable, dropForeignKeys, addColumns, setDefaults, allowEmpty],
  ...[addIndexes, dropUnique, addForeignKeys, fill],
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

const findAll: Stage = (engine, pair, table) => [
  ...stricter(pair).map((column) => find(`find-empty ${of(table, column)}`, sql.findEmpty(engine, table, column))),
  ...newlyUnique(pair).map((key) => find(`find-repeated ${key.name}`, sql.findRepeated(engine, table, key))),
  ...back(pair).map((key) => find(`find-broken ${key.name}`, sql.findBroken(engine, table, key))),
];

const requireColumns: Stage = (engine, pair, table) =>
  stricter(pair).map((column) => step(`require ${of(table, column)}`, sql.requireColumn(engine, table, column)));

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
  const { id } = column.field;
  const isListed = changes.some(
    ({ change, collection: ref, field, part }) =>
      change === "add" && field === undefined && isSame(ref, collection) && (part === id || part === `${id}, id`),
  );
  const wasUnique = old?.keys.some(({ kind, columns }) => kind === "uq" && columns[1] === name);
  return !isListed && !wasUnique;
}

const addReplacements: Stage = (engine, pair, table, migration) =>
  added(pair, "ix")
    .filter((key) => isReplacement(pair, key, migration))
    .map((key) => step(`add-index ${key.name}`, sql.addIndex(engine, table, key), { does: "add-index", table, key }));

const isRemoved = ({ next, isHidden }: Pair) => next === undefined && !isHidden;
const goneColumns = ({ old, next }: Pair): Column[] =>
  old === undefined || next === undefined ? [] : old.columns.filter((column) => !has(next, column));

const forget: Stage = (_engine, pair, table) => {
  const { collection, isFolded } = pair;
  if (isFolded) {
    return [];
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

/** Folded forms go with their collection, and before it, or with its last text. */
const dropTables =
  (isFolded: boolean): Stage =>
  (engine, pair, table, migration) => {
    if (!isRemoved(pair) || pair.isFolded !== isFolded) {
      return [];
    }
    const text = isFolded ? table.columns.find(({ field }) => field !== undefined)?.field : undefined;
    const removal = findRemoval(migration, pair.collection) ?? removalOf(migration, pair.collection, text);
    return [{ ...step(`drop-table ${table.name}`, sql.dropTable(engine, table)), removal }];
  };

const contracting: readonly Stage[] = [
  ...[fill, findAll, requireColumns, addUnique, addKeysBack, addReplacements],
  ...[forget, dropIndexes, dropColumns, dropTables(true), dropTables(false)],
];
