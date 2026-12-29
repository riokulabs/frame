# RFC 17: From the model to tables

Status: accepted

Stories: S-024.1 (a link into another workspace). It is the base of S-023 and S-027

Decisions used: DAT-01, DAT-08, DAT-16, DAT-21, DAT-45, TEN-02, CON-16

Decisions added or changed: none

## Summary

`tablesOf` turns the model (RFC 13) into tables, and `createStatements` turns these into SQL for PostgreSQL or MariaDB. RFC 2 shows the result for one example; the rules are here. Where the two differ, this RFC counts.

RFC 18 and 19 say how a table changes later. The tables for history, events and jobs come with the RFC that first writes them.

## Example

```ts
const built = tablesOf("postgres", model);
if (built.ok) console.log(createStatements("postgres", built.tables).join(";\n"));
```

The index `team, status, updatedAt` of `ticket` becomes this on PostgreSQL. The digits come from the content of the index, so its name never clashes:

```sql
CREATE INDEX "sys_ix_ticket_17926293fb" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "status" NULLS FIRST, "updated_at", "id");
```

## Rules

### From the model to tables

1. `tablesOf` gives one table for each collection, and `sys_member`. A collection with a `string` has a second one for folded forms (RFC 28), and so has `sys_member`. It runs no SQL.
2. A collection with `scope: global` gives `database.unsupported_collection`, which says "not yet". So does a relation to one, and a collection with a field that RFC 13 rule 89 refuses. The message names the field.
3. Tables and columns have the names of RFC 13 rules 58 to 61. A collection or field that was renamed keeps its first one, which comes in as `names`.
4. The columns are `workspace_id`, `id`, `version`, `edit_version`, `created_at`, `created_by`, `updated_at` and `updated_by`, then those of the fields as they stand in the model.
5. `created_by` and `updated_by` may be empty and have no foreign key: a system role is no member.
6. Fields have these types. Several types are several columns, in the order of RFC 13 rule 60:

   | Field                         | PostgreSQL                                      | MariaDB                                     |
   | ----------------------------- | ----------------------------------------------- | ------------------------------------------- |
   | `string`                      | `varchar(64)`, `(128)`, `(256)` or `(512)`      | as on PostgreSQL (rule 30)                  |
   | `text`                        | `text`                                          | `mediumtext`                                |
   | `enum`, `state`               | `varchar(64)`                                   | `varchar(64)`                               |
   | `integer`, `bigint`, `number` | `bigint`                                        | `bigint`                                    |
   | `money`                       | `numeric(19,4)`, `char(3)`                      | `decimal(19,4)`, `char(3)`                  |
   | `period`                      | `timestamptz(3)`, `timestamptz(3)`              | `datetime(3)`, `datetime(3)`                |
   | `zonedDatetime`               | `timestamp(3)`, `varchar(64)`, `timestamptz(3)` | `datetime(3)`, `varchar(64)`, `datetime(3)` |
   | `relation`                    | `uuid`                                          | `uuid`                                      |
   | any other                     | as in RFC 16 rule 38                            | as in RFC 16 rule 38                        |

   A column of a `state` holds the ID of the state, such as `st_open`, and never its name. So a state can be renamed without a change to any record. An `enum` holds the text of the option.

7. Each text column compares by its characters: `COLLATE "C"` on PostgreSQL, `utf8mb4_nopad_bin` on MariaDB. That holds for `sys_` tables too.
8. A `required` field, a `number` and a `state` are `NOT NULL`. In a required `period`, only the start is.
9. A column has the default of its field, and a `state` that of its `initial`. A `string`, a `text`, and a field with several columns, have none. This is only a net for an older release: `data` always sends every value. For a `string` that net would do harm. The older release does not write the folded form (RFC 28), so a search would leave the record out. The default of a `datetime` is written without its `Z` on MariaDB, which refuses the table otherwise.
10. The primary key is `(workspace_id, id)`.
11. The row of a member who leaves or is removed stays, with the state `removed` and with its `user_id`. Without the row, nobody with a ticket could leave. Without `user_id`, nobody would know that this user was removed, and signing in once would let them back in (RFC 45 rule 44). It becomes empty only when the user is deleted. Whatever removes a member takes away all their roles and ends their tokens and agents in the same transaction, so that nobody has their old rights if they are invited again.

### Indexes and foreign keys

12. An index starts with `workspace_id` and ends with `id`. Of a `zonedDatetime` it has the moment alone, `_utc`, because lists are sorted and narrowed by it. An `id` that is there already is not added again. Indexes that come out with the same columns are one: `["team"]` and `["team", "id"]` give one index.
13. A `unique` field and a `number` get a unique index on `workspace_id` and their column, with nothing behind.
14. Each relation gets an index on its column, unless another index of the table starts with `workspace_id` and that column. So no database makes one by itself.
15. A table has at most 63 indexes beside its primary key, because MariaDB takes no more. More gives `database.too_many_indexes`, on both databases.
16. On PostgreSQL, each field in an ordinary index is `NULLS FIRST`, also a required one. So an index still fits when its field becomes required or optional. Primary and unique keys, and `id`, `created_at` and `updated_at`, have the order of the server. If an RFC writes out an index of a table of the framework, that text counts, such as `"leads_to" NULLS FIRST` in RFC 24. PostgreSQL uses an index for a sorted list only if the list names the same place for empty values, also when none is empty (DAT-21). So a list says:

    | Sorted by                                                           | Upwards           | Downwards         |
    | ------------------------------------------------------------------- | ----------------- | ----------------- |
    | Any other field, also a unique one behind another field             | `asc nulls first` | `desc nulls last` |
    | A unique field in first place, and `id`, `created_at`, `updated_at` | `asc`             | `desc`            |

    Empty values are lowest, and no key can give that order for a unique field that may be empty. So such a list is read in two statements: one for the records without a value, by their ID, and one for the others.
17. Each relation gets a foreign key on `(workspace_id, <column>)` to `(workspace_id, id)`, always with `RESTRICT`, except that of RFC 28 rule 7. So a row cannot point into another workspace, even when the code has a fault.
18. The name of an index or key is `sys_<kind>_<table>_<hash>`. The kind is `pk`, `ix`, `uq` or `fk`. The table is cut to 40 characters.
19. The hash is the first 10 hexadecimal digits of the SHA-256 of `JSON.stringify([kind, table, ...columns])`, with the whole name of the table.
20. Every name in SQL is quoted (DAT-45).
21. `createStatements` gives the tables first, then all foreign keys. So two collections can point to each other.
22. `keyOf` finds a `uq` or `fk` by its name, and gives its collection and the fields of its columns.
23. For a primary key it gives the collection and no field. MariaDB calls each of them `PRIMARY`, so that name is found by the table.
24. A default that is text stands in the statement itself. In it, each `'` and each `\` is doubled, and on PostgreSQL it is written as `E'…'`. Otherwise a text from a schema file could end the value and add SQL of its own.
25. One function writes such a text, also for RFC 19. It counts on the `sql_mode` of RFC 16 rule 42: with `NO_BACKSLASH_ESCAPES`, a doubled `\` would stay two.

### What does not depend on the server

26. On MariaDB each table is created with `ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin`. With another engine as the server's default, the foreign keys of rule 17 would be ignored without an error.
27. The columns of a table weigh at most 7,900: a `string`, `text`, `enum` or `state` 41, a `zonedDatetime` 56, any other field 24. More gives `database.row_too_large`, on both databases. Otherwise MariaDB creates the table and later refuses some of its records. That
    leaves room for 192 fields with text.
    The declared length of the columns together is at most 65,535 bytes, which is the limit of MariaDB: a `string` counts four bytes for each character of its column and two more (rule 30), an `enum` or `state` 258, a `zonedDatetime` 274, a `text` 11, any other field 24, and so does each of the eight columns of rule 4. More gives the same error, on both databases. So a collection has at most 192 fields of the type `string` with a `max` of 64, 126 with 128, 63 with 256, and 31 without one, as long as their `max` was never larger. `text` has room for the others.
28. **On PostgreSQL, `workspace_id` of each table whose keys begin with it gets `n_distinct = -0.01`,** also those of the framework, and each month of the history when it is made. A split table gets `n_distinct_inherited` with the same value too, because the server counts all its parts together by that one. It tells the server to count on at least about 100 rows for a workspace that it does not look up. Without it, with few rows in each of many workspaces, every index that begins with `workspace_id` looks as good to it as the whole key. The hint counts only together with rule 117 of [RFC 16](./0016-connections-and-transactions.md): by itself it leaves some cases as they were, and makes one worse.
29. `migrate expand` sets it on each table that has no value for `n_distinct`, also on those that are there already, and then has the server look at this one column (`ANALYZE`), because it counts only from the next look on. A value that an operator has set stays. Neither keeps anybody from reading or writing. A table that somebody else holds at that moment is left for the next `expand`. An older release notices nothing. The account of the app cannot change it.
30. **The column of a `string` has room for 64, 128, 256 or 512 characters:** the smallest of these that holds its `max`. Never less than 64, because MariaDB keeps a column of up to 255 bytes whole in the row, and then it would count more than 41 in rule 27. PostgreSQL knows no such limit, but the same widths hold there, so that an app and a plugin fit on both. `sys_member` stays as it is.
31. The width goes by the largest `max` that the field had in the migrations, up to and with the one whose tables are meant, also if that is still a plan. So a column gets wider in the migration that raises the `max`, also when later ones are finished already. A smaller `max` changes no column, because making one narrower would copy the table. A database that is made new has the widths of one that grew by the same files. The folded form (RFC 28) has the width of its text.
32. **On the server, a column can have more room than rule 31 says:** before there were four widths, each had 512. So no step makes a column narrower. One that is to widen a column looks at the server first, and does nothing if there is room.

## Tables and types

`sys_member` on PostgreSQL. RFC 13 calls it `core.member`:

```sql
CREATE TABLE "sys_member" (
  "workspace_id" uuid           NOT NULL,
  "id"           uuid           NOT NULL,
  "version"      bigint         NOT NULL,
  "edit_version" bigint         NOT NULL,
  "created_at"   timestamptz(3) NOT NULL,
  "created_by"   uuid,
  "updated_at"   timestamptz(3) NOT NULL,
  "updated_by"   uuid,
  "user_id"      uuid,                             -- absent for an agent, and once the user is deleted
  "kind"         varchar(16) COLLATE "C" NOT NULL, -- 'person' or 'agent'
  "state"        varchar(16) COLLATE "C" NOT NULL, -- 'active', 'suspended' or 'removed'
  "name"         varchar(512) COLLATE "C",         -- RFC 50
  CONSTRAINT "sys_pk_sys_member_c4af15e185" PRIMARY KEY ("workspace_id", "id"),
  CONSTRAINT "sys_uq_sys_member_d5ec8e19d4" UNIQUE ("workspace_id", "user_id")
);
```

```ts
export interface Table {
  readonly name: string;
  readonly collection: Ref;
  readonly columns: readonly Column[];
  readonly keys: readonly Key[];
  readonly folds?: 1; // only for a table of folded forms (RFC 28)
}
export interface Column {
  readonly name: string;
  readonly field?: Ref; // absent for a column of the framework
  readonly form: keyof Forms;
  readonly type: string; // as this engine writes it, with its collation
  readonly required: boolean;
  readonly default?: string | number | boolean;
}
export interface Key {
  readonly name: string;
  readonly kind: "pk" | "ix" | "uq" | "fk";
  readonly columns: readonly string[];
  readonly target?: string; // the table that a foreign key points to
  readonly onDelete?: "cascade"; // only for the table of RFC 28; absent: `RESTRICT`
}
export type StoredNames = (collection: Ref, field?: Ref) => string | undefined; // the first name of what was renamed
export type TablesOutcome =
  | { readonly ok: true; readonly tables: readonly Table[] }
  | { readonly ok: false; readonly problems: readonly DatabaseProblem[] };

export function tablesOf(engine: Engine, model: Model, names?: StoredNames): TablesOutcome;
export function createStatements(engine: Engine, tables: readonly Table[]): readonly string[];
export function keyOf(tables: readonly Table[]): (constraint: string, table: string) => KeyUse | undefined;
```

`Ref` and `Model` are those of RFC 13. `Engine`, `Forms` and `KeyUse` are those of RFC 16, whose `openDatabase` takes what `keyOf` gives. `DatabaseProblem` has `code`, `message`, `where` and `fix`, as in RFC 13.

```
packages/core/database/src/
  tables/  tables.ts  columns.ts  keys.ts  names.ts  create.ts
```

## Errors

| Code                              | When                                | What the caller can do                                                                     |
| --------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------ |
| `database.unsupported_collection` | Rule 2                              | Give the collection the scope `workspace`, or wait with the field                          |
| `database.too_many_indexes`       | Rule 15, with the number of indexes | Remove relations or indexes, or split the collection                                       |
| `database.row_too_large`          | Rule 27, with the weight or length  | For the length, a smaller `max` for new fields, or a `text`. For both, a second collection |

## Security and tenancy

- **What keeps workspaces apart here:** the foreign keys of rule 17. They hold for whoever writes, also past the framework. On MariaDB each connection of the app switches their check on (RFC 16 rule 42), because a server can have it off. On PostgreSQL only a superuser can switch it off, and nothing here looks for that.
- **Names from a schema file** reach SQL only quoted (rule 20). RFC 13 allows letters, digits, underscores and, in a key, hyphens. A default, such as an option of an `enum`, can be any text, so rule 24 holds for it.
- **Two at once, a repeat, a crash:** nothing here writes. RFC 19 runs the statements.

## What we did not choose, and why

| Alternative                                             | Why not                                                                                                                 |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Names of indexes left to the server                     | On PostgreSQL, an index and a table share their names. A collection `ticket_requester` could be created on MariaDB only |
| An index for a relation only where a developer lists it | MariaDB makes one anyway, so the tables would differ, and on PostgreSQL deleting a member would read every ticket       |
| A last part in the name that counts up                  | The same index would get another name in another app, and a run could not tell whether it is there                      |

## How to test it

Expected tables are written by hand and compared whole. Rules 12, 15 to 17 and 21 also run on both databases.

| Rules    | Test                                                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 to 11  | `ticket` and `csat__survey` of RFC 2, and one collection with every type, each with a default where it may have one, created on both databases. The column of a `string` has none. A renamed state: the same column and default                                    |
| 12 to 16 | `["team"]` beside `["team", "id"]`. 63 indexes, created on MariaDB, and 64. A list sorted by an optional field reads its index, up and down                                                                                                                        |
| 17       | A message of one workspace that points to a ticket of another, written past the framework: refused                                                                                                                                                                 |
| 18, 19   | Collections named `order` and like an index, and one of 63 characters. Generated: two different indexes never share a name                                                                                                                                         |
| 21       | Two collections that point to each other, and one that points to itself                                                                                                                                                                                            |
| 22, 23   | One key of each kind, `PRIMARY` with its table, and a name that nobody knows                                                                                                                                                                                       |
| 26       | On a MariaDB server started with `default_storage_engine=Aria`, `innodb_default_row_format=compact`, an empty `sql_mode` and `foreign_key_checks=0`: a message that points to nobody is refused, and a `string` has its index                                      |
| 27       | 192 fields with text, and 109 beside 141 others: a record with 40 bytes in each is saved on both databases. 193 are refused                                                                                                                                        |
| 24, 25   | Defaults of an `enum` with `\`, `'`, `\'`, and one that tries to add a column, on both databases: the table has its columns and no more, and a new record gets the text as it was                                                                                  |
| 28, 29   | (PostgreSQL) Each table that `expand` makes, and each new month, has it: asked of the server for all at once. A database of the last release has it after `expand`                                                                                                 |
| 30 to 32 | 126 texts with a `max` of 128 and 192 with 64, each filled with characters of four bytes: saved and changed on both. Three migrations, of which the second raises a `max`, on a database that has the first. A column of 512 whose `max` goes from 60 to 100 stays |

**Tried so far,** on small tables: the statements for tables, names, the order of IDs and foreign keys on PostgreSQL 16 and MariaDB 11.8, rule 16 on PostgreSQL, rules 15, 26 and 27 on MariaDB, and rule 24 on MariaDB and on PostgreSQL's build for Node.js.

## Left out

- Fields that a plugin adds to a collection of another owner (FND-13).
- Global collections, and tables with drafts or languages.
- Files (S-058). Their tables come with their design. Those for relations to several records are in [RFC 67](./0067-fields-with-several-links.md).
