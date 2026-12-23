# RFC 16: Connections and tables

<<<<<<< HEAD
Status: draft
=======
Status: accepted
>>>>>>> rfc-0016

Stories: S-024.1 (a link into another workspace, and code without a workspace). It is the base of S-027 and S-028

Decisions used: DAT-01, DAT-02, DAT-07, DAT-08, DAT-09, DAT-15, DAT-16, DAT-21, DAT-45, TEN-02, TEN-13, CON-16

Decisions added or changed: none

## Summary

`database` is the only package that talks to a database. It does two things. `openDatabase` gives connections: every call names one workspace, runs in one transaction, and gets the same values and errors from PostgreSQL and MariaDB.
`tablesOf` turns the model (RFC 13) into tables. RFC 2 shows the result for one example; the rules are here. Where the two differ, this RFC counts.

How a table changes later is RFC 17. The tables for history, events and jobs come with the RFC that first writes them.

## Example

<<<<<<< HEAD
`data` closes a ticket. No app or plugin sees this code:
=======
`data` closes a ticket. No app or plugin sees this code. It is shortened: a real change also raises `version`.
>>>>>>> rfc-0016

```ts
const db = await openDatabase({
  engine: "postgres",
  host: "db.internal",
  name: "helpdesk",
  user: "app",
  password,
  tables,
});

const closed = await db.transaction(workspaceId, async (session) => {
  const [found] = await session.lock("ticket", [ticketId]);
  if (found === undefined) return false;
  await session.run(
    session.build
      .updateTable("ticket")
      .set({ status: "st_closed", updated_at: stored("datetime", now) })
      .where("workspace_id", "=", session.workspaceId)
      .where("id", "=", ticketId),
  );
  return true;
});

const open = await db.read(workspaceId, (session) =>
  session.rows(
    session.build
      .selectFrom("ticket")
      .select(["id", "number", "updated_at"])
      .where("workspace_id", "=", session.workspaceId)
      .where("status", "=", "st_open"),
    { id: "id", number: "integer", updated_at: "datetime" },
  ),
);
// [{ id: "019b…", number: 4711, updated_at: "2026-12-22T10:00:00.000Z" }], on both databases
```

If the database ends this transaction because another one is in the way, the whole function runs again. If the connection breaks while saving, nobody knows whether the ticket is closed. That is `database.outcome_unknown`, and it is
not repeated.

The index `team, status, updatedAt` of `ticket` becomes this on PostgreSQL. The digits come from the content of the index, so its name never clashes:

```sql
CREATE INDEX "sys_ix_ticket_17926293fb" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "status", "updated_at", "id");
```

## Rules

### Opening and closing

<<<<<<< HEAD
1. `openDatabase` connects once before it answers. If that fails, it gives `database.unavailable`.
2. A server other than PostgreSQL from 16 or MariaDB from 11.8 gives `database.unsupported_server`. So does a PostgreSQL database whose encoding is not UTF-8.
3. The connection is encrypted and the certificate checked, unless `tls` is `false`.
4. A pool holds at most `max` connections, 10 if it is absent.
5. A call that gets no connection within 2 seconds gives `database.busy`.
=======
1. `openDatabase` connects once before it answers. If that fails or takes longer than 5 seconds, it gives `database.unavailable`. When its `signal` is aborted before that, it throws the reason of the signal.
2. A server other than PostgreSQL from 16 or MariaDB from 11.8 gives `database.unsupported_server`. So does a PostgreSQL database whose encoding is not UTF-8.
3. The connection is encrypted and the certificate checked, unless `tls` is `false`.
4. A pool holds at most `max` connections, 10 if it is absent.
5. A call that gets no connection within 2 seconds gives `database.busy` if all are in use, and `database.unavailable` if the server cannot be reached.
>>>>>>> rfc-0016
6. A connection that breaks before its transaction began is replaced by another one, within the 2 seconds of rule 5. The caller does not notice.
7. After `close` was called, each new call gives `database.unavailable`.
8. `close` waits for the calls that run. When its `signal` is aborted, it breaks their connections instead.

### One workspace for each call

9. `read` and `transaction` take the ID of a workspace first. There is no way to reach records without one.
10. If that is anything but an ID of version 7 in small letters, the call gives `workspace.missing`, and no connection is taken.
11. The database that belongs to the workspace is looked up inside `database`. A caller neither learns nor chooses it. Until another RFC brings a list of workspaces, all are in the one that was opened.
12. A caller writes only the name of a table. Where one connection serves several databases (TEN-13), `session.build` puts the name of the right one in front.
13. `session.workspaceId` is the workspace of the call. `database` does not add it to a statement: `data` does, for every read and write.

### A transaction

14. `transaction` runs its function in one transaction, at READ COMMITTED. If the function returns, it is saved. If it throws, all is undone, and the caller gets what was thrown.
<<<<<<< HEAD
15. `read` runs its function in a transaction that cannot write. An attempt to write there gives `database.failed`.
=======
15. `read` runs its function in a transaction at READ COMMITTED that cannot write. So each statement sees what was saved before it began, on both databases. An attempt to write there gives `database.failed`.
>>>>>>> rfc-0016
16. If a statement failed, the transaction is undone, even if the function caught the error. Otherwise PostgreSQL would answer the commit without an error and save nothing, and MariaDB would save the other half.
17. After a failed statement, each further one in that transaction gives the same error, without reaching the server.
18. The function runs again from its start after one of these errors, also when it comes while saving: `40001`, `40P01` and `55P03` on PostgreSQL; 1213, 1205 and 1020 on MariaDB.
19. It is repeated 3 times at most, after a random pause of up to 50, 100 and 200 milliseconds. Then the call gives `database.conflict`.
<<<<<<< HEAD
20. A connection that breaks before saving began gives `database.unavailable`. Nothing was saved.
=======
20. A connection that breaks before saving began gives `database.unavailable`. So does `transaction` on a server that allows only reading. Nothing was saved.
>>>>>>> rfc-0016
21. While saving, a broken connection, or an error that is not in rule 18, gives `database.outcome_unknown`. It is not repeated.
22. A `read` or `transaction` inside the function of another on the same database throws a `TypeError`. It would wait for a second connection while holding the first.
23. The statements of a session run one after another, in the order of the calls.
24. The end of a transaction waits for the statements that were started, also when nobody waited for them.
25. A session used after its function ended throws a `TypeError`.
26. When the `signal` of a call is aborted before saving began, no further statement starts, all is undone, and the call throws the reason of the signal.
27. A statement has 5 seconds, or `statementMs`. Longer gives `database.too_slow`.
28. Waiting for a locked row ends after 3 seconds, with an error of rule 18. When `statementMs` is less, rule 27 comes first.
29. `read` with `strong` sees everything that was saved before it began, also when another server of a Galera cluster saved it.

### Statements

30. `session.build` is the query builder of Kysely (DAT-02) for the engine in use. A statement runs only through `rows` or `run`: the builder's own `execute` throws a `TypeError`.
31. Each value is sent apart from the text of the statement.
32. `run` gives the number of rows that its condition found, also those that already had the new values.
33. `lock` locks the rows with these IDs in one table of the workspace, in the order of their IDs. It gives the IDs that exist.
34. `lock` uses `FOR NO KEY UPDATE` on PostgreSQL, so that a new record that points to a locked one does not wait. On MariaDB it is `FOR UPDATE`.
35. Whoever changes a record and adds one that points to it calls `lock` for the first before adding the second. The other order gave deadlocks on both databases.
36. No other package imports a driver or Kysely. `database` exports what a caller needs of it, such as `sql`.

### Values

37. `rows` gets the form of each column that it returns. A column without a form, or a form without a column, throws a `TypeError`.
38. A value has the same form on both databases:

    | Form            | In JavaScript                                              | PostgreSQL         | MariaDB                 |
    | --------------- | ---------------------------------------------------------- | ------------------ | ----------------------- |
    | `id`            | Text, small letters                                        | `uuid`             | `uuid`                  |
    | `text`          | Text                                                       | `varchar`, `text`  | `varchar`, `mediumtext` |
    | `integer`       | Number. One outside the safe range gives `database.failed` | `bigint`           | `bigint`                |
    | `bigint`        | Text                                                       | `bigint`           | `bigint`                |
    | `decimal`       | Text, with all digits of the column: `12.50`               | `numeric(p,s)`     | `decimal(p,s)`          |
    | `float`         | Number                                                     | `double precision` | `double`                |
    | `boolean`       | `true` or `false`                                          | `boolean`          | `boolean`               |
    | `date`          | `2026-12-22`                                               | `date`             | `date`                  |
    | `time`          | `10:00:00`                                                 | `time(0)`          | `time(0)`               |
    | `datetime`      | `2026-12-22T10:00:00.000Z`, always with three digits       | `timestamptz(3)`   | `datetime(3)`           |
    | `localDatetime` | `2026-12-22T10:00:00`                                      | `timestamp(3)`     | `datetime(3)`           |
<<<<<<< HEAD
    | `json`          | A JSON value                                               | `jsonb`            | `json`                  |
=======
    | `json`          | A JSON value. The order of the names in an object may change | `jsonb`            | `json`                  |
>>>>>>> rfc-0016

39. An empty column is `null` in every form.
40. A value of the form `datetime`, `localDatetime` or `json` is written through `stored(form, value)`. An object as a value that did not come from it throws a `TypeError`.
41. `-0` is stored as 0.
<<<<<<< HEAD
42. The result does not depend on the settings of the server, the account or the computer. Each connection sets its time zone to UTC, and on MariaDB also its character set and a strict `sql_mode`.
=======
42. The result does not depend on the settings of the server, the account or the computer. Every statement runs with the time zone UTC, and on MariaDB also with `utf8mb4` and a strict `sql_mode`, also when a program between app and server, such as PgBouncer, shares the connections.
>>>>>>> rfc-0016

### From the model to tables

43. `tablesOf` gives one table for each collection, and `sys_member`. It runs no SQL.
44. A collection with `scope: global` gives `database.unsupported_collection`, which says "not yet". So does a relation to one.
45. Tables and columns have the names of RFC 13 rules 58 to 61. A collection or field that was renamed keeps its first one, which comes in as `names`.
46. The columns are `workspace_id`, `id`, `version`, `edit_version`, `created_at`, `created_by`, `updated_at` and `updated_by`, then those of the fields as they stand in the model.
47. `created_by` and `updated_by` may be empty and have no foreign key: a system role is no member.
48. Fields have these types. Several types are several columns, in the order of RFC 13 rule 60:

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
    | any other                     | as in rule 38                                   | as in rule 38                               |

49. Each text column compares by its characters: `COLLATE "C"` on PostgreSQL, `utf8mb4_nopad_bin` on MariaDB. That holds for `sys_` tables too.
50. A `required` field, a `number` and a `state` are `NOT NULL`. In a required `period`, only the start is.
51. A column has the default of its field, and a `state` that of its `initial`. A `text`, and a field with several columns, have none. This is only a net for an older release: `data` always sends every value.
52. The primary key is `(workspace_id, id)`.
53. The row of a member who leaves stays, with the state `removed` and without `user_id`. Otherwise nobody with a ticket could leave.

### Indexes and foreign keys

54. An index starts with `workspace_id` and ends with `id`. An `id` that is there already is not added again.
55. A `unique` field and a `number` get a unique index on `workspace_id` and their column, with nothing behind.
56. Each relation gets an index on its column, unless another index of the table starts with `workspace_id` and that column. So no database makes one by itself.
<<<<<<< HEAD
57. On PostgreSQL, each column of an index that may be empty is `NULLS FIRST`. Without it, PostgreSQL does not use the index for a list in which empty values are lowest (DAT-21).
58. Each relation gets a foreign key on `(workspace_id, <column>)` to `(workspace_id, id)`, always with `RESTRICT`. So a row cannot point into another workspace, even when the code has a fault.
59. The name of an index or key is `sys_<kind>_<table>_<hash>`. The kind is `pk`, `ix`, `uq` or `fk`. The table is cut to 40 characters.
60. The hash is the first 10 hexadecimal digits of the SHA-256 of `JSON.stringify([kind, table, ...columns])`, with the whole name of the table.
61. Every name in SQL is quoted (DAT-45).
62. `createStatements` gives the tables first, then all foreign keys. So two collections can point to each other.

### Errors

63. An error of `database` is a `DatabaseError`. Its `message` never holds text of the server, an address, an account or a value.
64. Its `cause` holds the code of the server, the name of the constraint and the statement with placeholders. The text of the server is left out, because it repeats values of records.
65. `database.unique` and `database.reference` name the collection and its fields by owner and ID. They are found through the name of the constraint.
=======
57. A table has at most 63 indexes beside its primary key, because MariaDB takes no more. More gives `database.too_many_indexes`, on both databases.
58. On PostgreSQL, each column of an index that may be empty is `NULLS FIRST`. Without it, PostgreSQL does not use the index for a list in which empty values are lowest (DAT-21).
59. Each relation gets a foreign key on `(workspace_id, <column>)` to `(workspace_id, id)`, always with `RESTRICT`. So a row cannot point into another workspace, even when the code has a fault.
60. The name of an index or key is `sys_<kind>_<table>_<hash>`. The kind is `pk`, `ix`, `uq` or `fk`. The table is cut to 40 characters.
61. The hash is the first 10 hexadecimal digits of the SHA-256 of `JSON.stringify([kind, table, ...columns])`, with the whole name of the table.
62. Every name in SQL is quoted (DAT-45).
63. `createStatements` gives the tables first, then all foreign keys. So two collections can point to each other.

### Errors

64. An error of `database` is a `DatabaseError`. Its `message` never holds text of the server, an address, an account or a value.
65. Its `cause` holds the code of the server, the name of the constraint and the statement with placeholders. The text of the server is left out, because it repeats values of records. That is the exception in ADR 2 rule 24.
66. `database.unique` and `database.reference` name the collection and its fields by owner and ID. They are found through the name of the constraint.
67. An `id` that the workspace has already in this table gives `database.unique` with the collection and no field. On MariaDB the server calls every primary key `PRIMARY`, so there the table comes from the statement.
>>>>>>> rfc-0016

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
export type Engine = "postgres" | "mariadb";
export interface DatabaseOptions {
  readonly engine: Engine;
  readonly host: string;
  readonly port?: number;
  readonly name: string;
  readonly user: string;
  readonly password?: Secret; // RFC 10
  readonly tls?: false | { readonly ca: string }; // absent: the certificates that Node.js trusts
  readonly max?: number;
  readonly tables: readonly Table[];
  readonly signal?: AbortSignal;
}
export interface CallOptions {
  readonly statementMs?: number;
  readonly signal?: AbortSignal;
}
export interface ReadOptions extends CallOptions {
  readonly strong?: boolean;
}
export interface Database {
  readonly engine: Engine;
  read<T>(workspaceId: string, run: (session: Session) => Promise<T>, options?: ReadOptions): Promise<T>;
  transaction<T>(workspaceId: string, run: (session: Session) => Promise<T>, options?: CallOptions): Promise<T>;
  close(signal?: AbortSignal): Promise<void>;
}
export interface Session {
  readonly workspaceId: string;
  readonly build: Kysely<Record<string, Record<string, unknown>>>;
  rows<const S extends Shape>(query: Compilable<unknown>, shape: S): Promise<readonly Row<S>[]>;
  run(query: Compilable<unknown>): Promise<number>;
  lock(table: string, ids: readonly string[]): Promise<readonly string[]>;
}
export interface Forms {
  readonly id: string;
  readonly text: string;
  readonly integer: number;
  readonly bigint: string;
  readonly decimal: string;
  readonly float: number;
  readonly boolean: boolean;
  readonly date: string;
  readonly time: string;
  readonly datetime: string;
  readonly localDatetime: string;
  readonly json: Json;
}
export type Shape = Readonly<Record<string, keyof Forms>>;
export type Row<S extends Shape> = { readonly [K in keyof S]: Forms[S[K]] | null };

export interface Table {
  readonly name: string;
  readonly collection: Ref;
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

export function openDatabase(options: DatabaseOptions): Promise<Database>;
export function stored<F extends keyof Forms>(form: F, value: Forms[F] | null): Expression<unknown>;
export function tablesOf(engine: Engine, model: Model, names?: StoredNames): TablesOutcome;
export function createStatements(engine: Engine, tables: readonly Table[]): readonly string[];
```

`Ref` and `Model` are those of RFC 13, `Json` that of RFC 8, `Compilable` and `Expression` those of Kysely. `DatabaseProblem` has `code`, `message`, `where` and `fix`, as in RFC 13. `DatabaseError` has `code` and `cause`, and for
<<<<<<< HEAD
rule 65 `collection` and `fields`.
=======
rules 66 and 67 `collection` and `fields`.
>>>>>>> rfc-0016

```
packages/core/database/src/
  index.ts
  connect/      connect.ts  postgres.ts  mariadb.ts  values.ts
  transaction/  transaction.ts  session.ts  errors.ts
  tables/       tables.ts  columns.ts  keys.ts  names.ts  create.ts
```

## Errors

| Code                              | When                                                                                      | What the caller can do                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
<<<<<<< HEAD
| `database.unavailable`            | Rules 1, 7 and 20. Also inside `transaction`, a server that allows only reading           | Answer "try later". Nothing was saved                         |
=======
| `database.unavailable`            | Rules 1, 5, 7 and 20 | Answer "try later". Nothing was saved                         |
>>>>>>> rfc-0016
| `database.busy`                   | Rule 5                                                                                    | The same                                                      |
| `database.conflict`               | Rule 19                                                                                   | The same                                                      |
| `database.too_slow`               | Rule 27                                                                                   | Ask for less. Nothing was saved                               |
| `database.outcome_unknown`        | Rule 21                                                                                   | Look up the saved result of the request before doing it again |
<<<<<<< HEAD
| `database.unique`                 | Another record of the workspace has this value                                            | Name the field to the person                                  |
=======
| `database.unique`                 | Another record of the workspace has this value or this ID | Name the field to the person                                  |
>>>>>>> rfc-0016
| `database.reference`              | The target does not exist in this workspace, or something still points to what is deleted | The caller knows which of the two it did                      |
| `database.failed`                 | Any other error of the server: a fault in our code                                        | Report it                                                     |
| `database.unsupported_server`     | Rule 2                                                                                    | Install one of the versions that the message names            |
| `database.unsupported_collection` | Rule 44. A problem in the outcome of `tablesOf`                                           | Give the collection the scope `workspace`                     |
<<<<<<< HEAD
=======
| `database.too_many_indexes` | Rule 57. A problem in the outcome of `tablesOf`, with the number of indexes | Remove relations or indexes, or split the collection |
>>>>>>> rfc-0016
| `workspace.missing`               | Rule 10                                                                                   | Run the code for a request, a job or an event                 |

## Security and tenancy

- **Who may do this:** code of the core. The import table gives `database` to no plugin. A plugin runs as trusted code (FND-05), so this stops mistakes, not attacks.
<<<<<<< HEAD
- **What keeps workspaces apart here:** rules 9 to 12 and the foreign keys of rule 58. The condition on `workspace_id` in each statement comes from `data`. The leak test of S-024.2 shows whether it is ever missing.
=======
- **What keeps workspaces apart here:** rules 9 to 12 and the foreign keys of rule 59. The condition on `workspace_id` in each statement comes from `data`. The leak test of S-024.2 shows whether it is ever missing.
>>>>>>> rfc-0016
- **Row-level security** (TEN-12) can be added later without changing a caller, because every statement already runs in a transaction that knows its workspace.
- **The account of an app** needs no right to create or change tables. Migrations can use another one (RFC 17).
- **A repeat:** a function that runs again must have no effect outside the database (DAT-07). Nothing here can check that.
- **Two at once:** rules 18, 33 and 35.
- **Secrets:** the password is a `Secret`. It is in no error, and neither are the host and the account.

## What we did not choose, and why

| Alternative                                          | Why not                                                                                                                          |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Kysely's own drivers and transactions                | It has none for MariaDB, and its MySQL driver expects a pool with callbacks. Repeats, value forms and errors would still be ours |
| Finding the form of a value from the result          | A `bigint` column can hold an `integer`, a `bigint` or a `number`. The driver cannot know which, and `data` does                 |
| Savepoints, so that a failed statement can be passed | One more round trip for each statement that may fail. Checking first is enough so far                                            |
| Names of indexes left to the server                  | On PostgreSQL, an index and a table share their names. A collection `ticket_requester` could be created on MariaDB only          |
| Repeating after `database.outcome_unknown`           | It could do the same thing twice                                                                                                 |
| Any UUID as an ID                                    | MariaDB sorts version 4 in another order than PostgreSQL. Version 7 sorts alike on both                                          |

## How to test it

<<<<<<< HEAD
All but rules 43 to 62 need both databases. Expected tables are written by hand and compared whole.

| Rules    | Test                                                                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5, 6     | A full pool, and a pool whose server was restarted                                                                                                                    |
=======
All but rules 43 to 63 need both databases. Expected tables are written by hand and compared whole.

| Rules    | Test                                                                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 5, 6  | An address that never answers. A full pool, a pool whose server was restarted, and one whose server is gone                                                                                                                    |
>>>>>>> rfc-0016
| 10       | `undefined`, `null`, empty, a list, an object with `toString`, an ID of version 4, capitals                                                                           |
| 16, 17   | A unique value twice; the function catches the error and returns. Nothing is saved, on both                                                                           |
| 18, 19   | Two transactions that block each other: both are saved in the end. One that is blocked each time: `database.conflict` after 4 tries                                   |
| 21       | A proxy cuts the connection after it passed the commit on. The function ran once                                                                                      |
| 22 to 26 | One case each                                                                                                                                                         |
| 32       | An update that changes nothing: the same number on both                                                                                                               |
| 37 to 42 | One table of values with the edges of each form, written and read on both, with the server and the computer in another time zone, and with an empty `sql_mode` before |
| 43 to 53 | `ticket` and `csat__survey` of RFC 2, and one collection with every type                                                                                              |
<<<<<<< HEAD
| 54 to 57 | A list sorted by an optional field reads its index, up and down                                                                                                       |
| 58       | A message of one workspace that points to a ticket of another, written past the framework: refused                                                                    |
| 59, 60   | Collections named `order` and like an index, and one of 63 characters. Generated: two different indexes never share a name                                            |
| 62       | Two collections that point to each other, and one that points to itself                                                                                               |
| 63, 64   | For each error: neither a password, a host nor a value of a record appears when the whole error is printed                                                            |

**Tried so far,** on small tables: the statements for tables, names, order of IDs, foreign keys and the settings of a session on PostgreSQL 16 and MariaDB 11.8; rules 16 and 57 on PostgreSQL; the builder of rule 30 and the types of
=======
| 54 to 58 | 63 indexes, created on MariaDB, and 64. A list sorted by an optional field reads its index, up and down                                                                                                       |
| 59       | A message of one workspace that points to a ticket of another, written past the framework: refused                                                                    |
| 60, 61   | Collections named `order` and like an index, and one of 63 characters. Generated: two different indexes never share a name                                            |
| 63       | Two collections that point to each other, and one that points to itself                                                                                               |
| 64 to 67 | A taken ID on both. For each error: neither a password, a host nor a value of a record appears when the whole error is printed                                                            |

**Tried so far,** on small tables: the statements for tables, names, order of IDs, foreign keys and the settings of a session on PostgreSQL 16 and MariaDB 11.8; rules 16 and 58 on PostgreSQL; rule 57 and the name `PRIMARY` on MariaDB 11.8; the builder of rule 30 and the types of
>>>>>>> rfc-0016
rule 37 without a database. **Not tried:** a broken connection, `strong` on a cluster, and rules 16 and 32 on MariaDB.

## Left out

- The list of workspaces, isolated ones, and the pools for many databases (S-028). One pool for many databases on MariaDB waits for its test.
- Fields that a plugin adds to a collection of another owner (FND-13).
- Conditions as SQL. They come with the RFC on reads.
- Work that covers all workspaces of a database, such as sending events on. The RFC that needs it adds the call.
- Where the address of the database stands in the configuration of an app, and who calls `openDatabase`.
- Global collections, and tables with drafts or languages.

## Changes

None.
