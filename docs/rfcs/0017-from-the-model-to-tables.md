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
CREATE INDEX "sys_ix_ticket_17926293fb" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "status", "updated_at", "id");
```

## Rules

### From the model to tables

1. `tablesOf` gives one table for each collection, those of rule 28, and `sys_member`. It runs no SQL.
2. A collection with `scope: global` gives `database.unsupported_collection`, which says "not yet". So does a relation to one, and a collection with a field of the type `file`. The message names the field.
3. Tables and columns have the names of RFC 13 rules 58 to 61. A collection or field that was renamed keeps its first one, which comes in as `names`.
4. The columns are `workspace_id`, `id`, `version`, `edit_version`, `created_at`, `created_by`, `updated_at` and `updated_by`, then those of the fields as they stand in the model.
5. `created_by` and `updated_by` may be empty and have no foreign key: a system role is no member.
6. Fields have these types. Several types are several columns, in the order of RFC 13 rule 60:

   | Field                         | PostgreSQL                                      | MariaDB                                     |
   | ----------------------------- | ----------------------------------------------- | ------------------------------------------- |
   | `string`                      | `varchar(512)`                                  | `varchar(512)`                              |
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
9. A column has the default of its field, and a `state` that of its `initial`. A `text`, and a field with several columns, have none. This is only a net for an older release: `data` always sends every value. The default of a `datetime` is written without its `Z` on MariaDB, which refuses the table otherwise.
10. The primary key is `(workspace_id, id)`.
11. The row of a member who leaves stays, with the state `removed` and without `user_id`. Otherwise nobody with a ticket could leave.

### Indexes and foreign keys

12. An index starts with `workspace_id` and ends with `id`. An `id` that is there already is not added again. Indexes that come out with the same columns are one: `["team"]` and `["team", "id"]` give one index.
13. A `unique` field and a `number` get a unique index on `workspace_id` and their column, with nothing behind.
14. Each relation without `many` gets an index on its column, unless another index of the table starts with `workspace_id` and that column. So no database makes one by itself.
15. A table has at most 63 indexes beside its primary key, because MariaDB takes no more. More gives `database.too_many_indexes`, on both databases.
16. On PostgreSQL, each column of an index that may be empty is `NULLS FIRST`. Without it, PostgreSQL does not use the index for a list in which empty values are lowest (DAT-21).
17. Each relation without `many` gets a foreign key on `(workspace_id, <column>)` to `(workspace_id, id)`, always with `RESTRICT`. So a row cannot point into another workspace, even when the code has a fault.
18. The name of an index or key is `sys_<kind>_<table>_<hash>`. The kind is `pk`, `ix`, `uq` or `fk`. The table is cut to 40 characters.
19. The hash is the first 10 hexadecimal digits of the SHA-256 of `JSON.stringify([kind, table, ...columns])`, with the whole name of the table.
20. Every name in SQL is quoted (DAT-45).
21. `createStatements` gives the tables first, then all foreign keys. So two collections can point to each other.
22. `keyOf` finds a `uq` or `fk` by its name, and gives its collection and the fields of its columns.
23. For the primary key of a collection's table it gives the collection and no field. MariaDB calls each of them `PRIMARY`, so that name is found by the table.
24. A default that is text stands in the statement itself. In it, each `'` and each `\` is doubled, and on PostgreSQL it is written as `E'…'`. Otherwise a text from a schema file could end the value and add SQL of its own.
25. One function writes such a text, also for RFC 19. It counts on the `sql_mode` of RFC 16 rule 42: with `NO_BACKSLASH_ESCAPES`, a doubled `\` would stay two.

### What does not depend on the server

26. On MariaDB each table is created with `ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin`. With another engine as the server's default, the foreign keys of rule 17 would be ignored without an error.
27. The columns of a table weigh at most 7,900: a `string`, `text`, `enum` or `state` 41, a `zonedDatetime` 56, any other field 24. More gives `database.row_too_large`, on both databases. Otherwise MariaDB creates the table and later refuses some of its records. That
    leaves room for 192 fields with text.

### Relations to several records

28. A relation with `many` has no column in the table of its collection (RFC 13 rule 87). It has a **table of its field**, which `tablesOf` gives right after the table of the collection, in the order of the fields.
29. Its name is `sys_link_<table>_<field>_<hash>`. `<table>` is the name of the collection's table, and `<field>` that of the field, written as in RFC 13 rule 59. `<table>_<field>` is cut to 40 characters.
30. The hash is made as in rule 19 from `["link", table, field]`, with both names whole. Rule 3 holds: after a rename, the first names count.
31. It has `workspace_id`, `record_id` and `target_id`, all `NOT NULL`. The primary key is all three in this order. So a link is there once at most, and the links of a record come by the ID of their target.
32. It has an index on `workspace_id`, `target_id`, `record_id`. It finds the records that point to one, and serves the foreign key.
33. It has two foreign keys, both with `workspace_id` first and with `RESTRICT`: `(workspace_id, record_id)` to the table of its collection, and `(workspace_id, target_id)` to that of the target. So neither end of a link can be in another workspace.
34. Rules 7, 18 to 21 and 26 hold for these tables. Rules 4, 10 and 12 to 15 do not: they have no `id` and no `version`, and their indexes are those named here. They count neither towards the 63 indexes nor towards the weight of the collection.
35. `keyOf` gives the collection that has the field, and the field, for the primary key and for the foreign key to the target. For the foreign key to the record it gives the collection and no field.

`service.devices`, a relation with `many`:

```sql
CREATE TABLE "sys_link_service_devices_f6b5470f69" (
  "workspace_id" uuid NOT NULL,
  "record_id"    uuid NOT NULL, -- the service, which has the field
  "target_id"    uuid NOT NULL, -- the device
  CONSTRAINT "sys_pk_sys_link_service_devices_f6b5470f69_fab2bfa293" PRIMARY KEY ("workspace_id", "record_id", "target_id")
);
CREATE INDEX "sys_ix_sys_link_service_devices_f6b5470f69_c027ed2e2a"
  ON "sys_link_service_devices_f6b5470f69" ("workspace_id", "target_id", "record_id");
ALTER TABLE "sys_link_service_devices_f6b5470f69" ADD CONSTRAINT "sys_fk_sys_link_service_devices_f6b5470f69_9a7bf063b8"
  FOREIGN KEY ("workspace_id", "record_id") REFERENCES "service" ("workspace_id", "id") ON DELETE RESTRICT;
ALTER TABLE "sys_link_service_devices_f6b5470f69" ADD CONSTRAINT "sys_fk_sys_link_service_devices_f6b5470f69_ef1b7ef4d6"
  FOREIGN KEY ("workspace_id", "target_id") REFERENCES "device" ("workspace_id", "id") ON DELETE RESTRICT;
```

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
  "user_id"      uuid,                             -- absent for an agent, and after leaving
  "kind"         varchar(16) COLLATE "C" NOT NULL, -- 'person' or 'agent'
  "state"        varchar(16) COLLATE "C" NOT NULL, -- 'active' or 'removed'
  CONSTRAINT "sys_pk_sys_member_c4af15e185" PRIMARY KEY ("workspace_id", "id"),
  CONSTRAINT "sys_uq_sys_member_d5ec8e19d4" UNIQUE ("workspace_id", "user_id")
);
```

```ts
export interface Table {
  readonly name: string;
  readonly collection: Ref;
  readonly field?: Ref; // for a table of rule 28
  readonly columns: readonly Column[];
  readonly keys: readonly Key[];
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

| Code                              | When                                | What the caller can do                                            |
| --------------------------------- | ----------------------------------- | ----------------------------------------------------------------- |
| `database.unsupported_collection` | Rule 2                              | Give the collection the scope `workspace`, or wait with the field |
| `database.too_many_indexes`       | Rule 15, with the number of indexes | Remove relations or indexes, or split the collection              |
| `database.row_too_large`          | Rule 27, with the weight            | Move fields to a collection of their own                          |

## Security and tenancy

- **What keeps workspaces apart here:** the foreign keys of rule 17. They hold for whoever writes, also past the framework. On MariaDB each connection of the app switches their check on (RFC 16 rule 42), because a server can have it off. On PostgreSQL only a superuser can switch it off, and nothing here looks for that.
- **Names from a schema file** reach SQL only quoted (rule 20). RFC 13 allows letters, digits, underscores and, in a key, hyphens. A default can be any text, so rule 24 holds for it.
- **Two at once, a repeat, a crash:** nothing here writes. RFC 19 runs the statements.

## What we did not choose, and why

| Alternative                                             | Why not                                                                                                                                                                                             |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names of indexes left to the server                     | On PostgreSQL, an index and a table share their names. A collection `ticket_requester` could be created on MariaDB only                                                                             |
| An index for a relation only where a developer lists it | MariaDB makes one anyway, so the tables would differ, and on PostgreSQL deleting a member would read every ticket                                                                                   |
| A last part in the name that counts up                  | The same index would get another name in another app, and a run could not tell whether it is there                                                                                                  |
| One table for all links                                 | A foreign key points to one table only, so nothing in the database would keep a link inside its workspace, or from pointing nowhere. The price of our way: up to 250 more tables for one collection |
| A name such as `service__devices` for a table of links  | A plugin `service` with a collection `devices` has that name (RFC 13 rule 58). Names with `sys_` are refused in schema files                                                                        |
| `ON DELETE CASCADE` from the record to its links        | The database would remove links that nobody writes into the history, and restoring would miss them                                                                                                  |

## How to test it

Expected tables are written by hand and compared whole. Rules 12, 15 to 17 and 21 also run on both databases.

| Rules    | Test                                                                                                                                                                                                                                                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 11  | `ticket` and `csat__survey` of RFC 2, and one collection with every type, each with a default where it may have one, created on both databases. A renamed state: the same column and default                                                                                                                                      |
| 12 to 16 | `["team"]` beside `["team", "id"]`. 63 indexes, created on MariaDB, and 64. A list sorted by an optional field reads its index, up and down                                                                                                                                                                                       |
| 17       | A message of one workspace that points to a ticket of another, written past the framework: refused                                                                                                                                                                                                                                |
| 18, 19   | Collections named `order` and like an index, and one of 63 characters. Generated: two different indexes never share a name                                                                                                                                                                                                        |
| 21       | Two collections that point to each other, and one that points to itself                                                                                                                                                                                                                                                           |
| 22, 23   | One key of each kind, `PRIMARY` with its table, and a name that nobody knows                                                                                                                                                                                                                                                      |
| 26       | On a MariaDB server started with `default_storage_engine=Aria`, `innodb_default_row_format=compact`, an empty `sql_mode` and `foreign_key_checks=0`: a message that points to nobody is refused, and a `string` has its index                                                                                                     |
| 27       | 192 fields with text, and 109 beside 141 others: a record with 40 bytes in each is saved on both databases. 193 are refused                                                                                                                                                                                                       |
| 24, 25   | Defaults with `\`, `'`, `\'`, a line break, and one that tries to add a column, on both databases: the table has its columns and no more, and a new record gets the text as it was                                                                                                                                                |
| 28 to 32 | `service.devices`, compared whole and created on both databases. A renamed collection and field: the same table. Two fields that are equal in the first 40 characters: two tables. The app's `service.devices` beside a collection `devices` of a plugin `service`. The services of one device among 100,000 links read the index |
| 31, 33   | Written past the framework: the same link twice, a link to a device of another workspace, and one whose service is in another. Each is refused. A record that points to itself                                                                                                                                                    |
| 34, 35   | A collection with 63 indexes and such a relation, created on MariaDB. One key of each kind                                                                                                                                                                                                                                        |

**Tried so far,** on small tables: the statements for tables, names, the order of IDs and foreign keys on PostgreSQL 16 and MariaDB 11.8, rule 16 on PostgreSQL, rules 15, 26 and 27 on MariaDB, and rule 24 on MariaDB and on PostgreSQL's build for Node.js.

## Left out

- Fields that a plugin adds to a collection of another owner (FND-13).
- Global collections, and tables with drafts or languages.
- Files (S-058). Until the RFC on keeping files, rule 2 refuses them.

## Changes

- 2026-12-23, before it is built: rule 2 also names a relation with `many` and a file. Otherwise a table would lack the field without a word.
- 2026-12-23: rules 28 to 35, the tables of relations to several records (S-054). Rules 1, 14, 17 and 23 follow them. Not tried on a database yet.
