# RFC 16: Connections and transactions

Status: accepted

Stories: S-024.1 (code without a workspace), S-052.1 and S-052.2 (a server that fails). It is the base of S-027 and S-028

Decisions used: DAT-01, DAT-02, DAT-07, DAT-08, DAT-09, DAT-15, DAT-16, TEN-02, TEN-13, CON-16

Decisions added or changed: none

## Summary

`database` is the only package that talks to a database. `openDatabase` gives connections: every call names one workspace, runs in one transaction, and gets the same values and errors from PostgreSQL and MariaDB.

RFC 17 turns the model into tables, RFC 18 and 19 change them. Nothing here depends on those.

## Example

`data` closes a ticket. No app or plugin sees this code. It is shortened: a real change also raises `version`.

```ts
const db = await openDatabase({
  engine: "postgres",
  host: "db.internal",
  name: "helpdesk",
  user: "app",
  password,
  keyOf: keyOf(tables),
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

## Rules

### Opening and closing

1. `openDatabase` connects once before it answers. If that fails or takes longer than 5 seconds, it gives `database.unavailable`. When its `signal` is aborted before that, it throws the reason of the signal.
2. A server other than PostgreSQL from 16 or MariaDB from 11.8 gives `database.unsupported_server`. So does a PostgreSQL database whose encoding is not UTF-8.
3. The connection is encrypted and the certificate checked, unless `tls` is `false`.
4. A pool holds at most `max` connections, 10 if it is absent.
5. A call that gets no connection within 2 seconds, or within 0.2 while far too many wait ([RFC 64](./0064-fair-turns.md) rule 13), gives `database.busy` if the server answers, and `database.unavailable` if it does not. A full pool says nothing about that: a server that hangs fills it too. So once a call has waited 1 second, the pool asks
   the server over one more connection than `max`, one question for all who wait. An answer counts for 1 second. No answer by the end of the 2 seconds means that the server does not answer. Here, "too many connections" is an answer. This connection stays open for the next question. It does not belong to the pool: it takes no place, and rule 79 does not close it. So a process has at most `max` and one more.
6. A connection that breaks before its transaction began is replaced by another one, within the 2 seconds of rule 5. The caller does not notice.
7. After `close` was called, each new call gives `database.unavailable`.
8. `close` waits for the calls that run. When its `signal` is aborted, it breaks their connections instead.

### One workspace for each call

9. `read` and `transaction` take the ID of a workspace first. There is no way to reach records without one.
10. If that is anything but an ID of version 7 in small letters, the call gives `workspace.missing`, and no connection is taken.
11. The database that belongs to the workspace is looked up inside `database`. A caller neither learns nor chooses it. It asks `placeOf` for that (RFC 35 rule 14). Without this option, all are in the one that was opened.
12. A caller writes only the name of a table. Each connection belongs to one database (TEN-13), so none is ever put in front. A name of a database in the statement of a caller is refused.
13. `session.workspaceId` is the workspace of the call. `database` does not add it to a statement: `data` does, for every read and write. Rule 52 refuses a statement without it.

### A transaction

14. `transaction` runs its function in one transaction, at READ COMMITTED. If the function returns, it is saved. If it throws, all is undone, and the caller gets what was thrown.
15. `read` runs its function in a transaction at REPEATABLE READ that cannot write. So all its statements see the database as it was at the first one, on both databases: rights that were asked for there and records that are read later are of the same moment (S-042.4). An attempt to write there gives `database.failed`.
16. If a statement failed, the transaction is undone, even if the function caught the error. Otherwise PostgreSQL would answer the commit without an error and save nothing, and MariaDB would save the other half.
    If the function then returns, the call throws the first error. If it throws another one, the caller gets that one.
17. After a failed statement, each further one in that transaction gives the same error, without reaching the server.
18. The function runs again from its start after one of these errors, also when it caught it, and also when it comes while saving: `40001`, `40P01` and `55P03` on PostgreSQL; 1213, 1205, 1020 and 1412 on MariaDB. It also runs again when it throws what `tryAgain()` gives.
19. It is repeated 3 times at most, after a random pause of up to 50, 100 and 200 milliseconds. Then the call gives `database.conflict`.
20. A connection that breaks before saving began gives `database.unavailable`. So does `transaction` on a server that allows only reading. Nothing was saved.
21. While saving, a broken connection, or an error that is not in rule 18, gives `database.outcome_unknown`. It is not repeated.
22. A `read` or `transaction` inside the function of another on the same database throws a `TypeError`. It would wait for a second connection while holding the first.
23. The statements of a session run one after another, in the order of the calls.
24. The end of a transaction waits for the statements that were started, also when nobody waited for them.
25. A session used after its function ended throws a `TypeError`.
26. When the `signal` of a call is aborted before saving began, no further statement starts, all is undone, and the call throws the reason of the signal.
27. A statement has 5 seconds, or `statementMs`. A server that ends it because of that gives `database.too_slow`.
28. Waiting for a locked row ends after 3 seconds, with an error of rule 18. When `statementMs` is less, rule 27 comes first.
29. `read` with `strong` sees everything that was saved before it began, also when another server of a Galera cluster saved it.

### Statements

30. `session.build` is the query builder of Kysely (DAT-02) for the engine in use. A statement runs only through `rows` or `run`: the builder's own `execute` throws a `TypeError`.
31. Each value is sent apart from the text of the statement.
32. `run` gives the number of rows that its condition found, also those that already had the new values.
33. `lock` locks the rows with these IDs in one table of the workspace, in the order of their IDs. It gives the IDs that exist.
34. `lock` uses `FOR NO KEY UPDATE` on PostgreSQL, so that a new record that points to a locked one does not wait. On MariaDB it is `FOR UPDATE`, and the statement names the primary key (`FORCE INDEX (PRIMARY)`). So does every other statement of `database` that locks or changes rows by a list of IDs. Without it, MariaDB reads the whole of a small table, and waits for rows that others have not saved yet, although they are not in the list.
35. Whoever changes a record and adds one that points to it calls `lock` for the first before adding the second. The other order gave deadlocks on both databases.
36. No other package imports a driver or Kysely. `database` exports no `sql`: also without its `raw`, that lets a whole query through as text. What a caller needs beyond the builder, `database` offers as a function with a name.

### Values

37. `rows` gets the form of each column that it returns. A column without a form, or a form without a column, throws a `TypeError`.
38. A value has the same form on both databases:

    | Form            | In JavaScript                                                | PostgreSQL         | MariaDB                 |
    | --------------- | ------------------------------------------------------------ | ------------------ | ----------------------- |
    | `id`            | Text, small letters                                          | `uuid`             | `uuid`                  |
    | `text`          | Text                                                         | `varchar`, `text`  | `varchar`, `mediumtext` |
    | `integer`       | Number. One outside the safe range gives `database.failed`   | `bigint`           | `bigint`                |
    | `bigint`        | Text                                                         | `bigint`           | `bigint`                |
    | `decimal`       | Text, with all digits of the column: `12.50`                 | `numeric(p,s)`     | `decimal(p,s)`          |
    | `float`         | Number                                                       | `double precision` | `double`                |
    | `boolean`       | `true` or `false`                                            | `boolean`          | `boolean`               |
    | `date`          | `2026-12-22`                                                 | `date`             | `date`                  |
    | `time`          | `10:00:00`                                                   | `time(0)`          | `time(0)`               |
    | `datetime`      | `2026-12-22T10:00:00.000Z`, always with three digits         | `timestamptz(3)`   | `datetime(3)`           |
    | `localDatetime` | `2026-12-22T10:00:00`                                        | `timestamp(3)`     | `datetime(3)`           |
    | `json`          | A JSON value. The order of the names in an object may change | `jsonb`            | `json`                  |

39. An empty column is `null` in every form.
40. A value of the form `datetime`, `localDatetime`, `json`, `bigint` or `decimal` is written through `stored(form, value)`. An object as a value that did not come from it throws a `TypeError`.
41. `-0` is stored as 0.
42. The result does not depend on the settings of the server, the account or the computer. Every statement runs with the time zone UTC, and on MariaDB also with `utf8mb4`, `foreign_key_checks=1`, `unique_checks=1` and the `sql_mode` `STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE`, also when a program between app and server, such as PgBouncer, shares the connections. On PostgreSQL the `search_path` is `public, pg_temp`, because a temporary table would otherwise be found before one in `public`. `DateStyle` is `ISO`, `extra_float_digits` is 1 and `client_encoding` is `UTF8`. On MariaDB `sql_select_limit` is 18446744073709551615, the highest number. With other values, a time could not be read, a `float` came back changed, and only some of the rows came, the last two without an error. No time goes to a driver or comes from it as a `Date`: that of MariaDB, 3.5.5, uses the time zone of the computer for it, whatever its option `timezone` says, and was hours off. Nothing is taken from environment variables or files of the computer, and an absent password means none.

### Errors

43. An error of `database` is a `DatabaseError`. Its `message` never holds text of the server, an address, an account or a value.
44. Its `cause` holds the code of the server, the name of the constraint and the statement with placeholders. The text of the server is left out, because it repeats values of records. That is the exception in ADR 2 rule 24. The error of the driver is nowhere on ours, because it can hold values.
45. `database.unique` and `database.reference` name the collection and its fields by owner and ID. `keyOf` finds them through the name of the constraint. Without `keyOf`, or when it does not know the name, both are absent.
46. An `id` that the workspace has already in this table gives `database.unique` with the collection and no field. On MariaDB the server calls every primary key `PRIMARY`, so there the table comes from the statement.

### A server that fails

47. A server that hangs keeps no time limit. So `database` itself stops waiting 1 second after the time of a statement, and breaks the connection. Then rule 20 holds. That includes starting a transaction.
48. Saving has 5 seconds. Without an answer by then, `database` breaks the connection, and rule 21 holds.
49. A server that answers, but says that it cannot work now, counts as a broken connection: `25P03`, `57P01`, `57P02`, `57P03`, `57P05`, `53100` and `53300` on PostgreSQL; 1021, 1040, 1047 and 1053 on MariaDB. With 1047, a Galera server says that it lost the others.
50. A connection goes back to the pool only after the server confirmed the end of the transaction. Otherwise it is closed.
51. `onState` is called once when the server no longer works, and once when it works again, with the code of the server. It never gets an account, an address or text of the server.

### A server that is slow, away or full

73. The pool opens connections by itself, and not in the time of a caller: opening one has 20 seconds, and a caller still waits 2 (rule 5). A connection that is ready after its caller has gone stays in the pool. Connections and tries to open one are together never more than `max`. The first one of `openDatabase` keeps rule 1.
74. After a try that failed, whatever the reason, the pool begins the next one only after a pause. The pause is random between half and all of a limit, which begins at 100 milliseconds, doubles each time, and is 5 seconds at most. It counts from the beginning of the last try, also when that one still waits for an answer. A connection that opens ends all this.
75. The pool tries only while somebody waits. If the pause has passed already, the first caller begins a try at once.
76. While tries fail, the question of rule 5 is not asked: what the last try said is the answer. A password or a database that is refused is given to each caller at once, without a try for each.
77. While a process has no connection, because the server was away or full, at most two tries wait at once, and they take one place. Before a third one begins, the younger one is given up, and the older one keeps its 20 seconds. When the older one ends, the younger one takes its part. When one of the two opens, the other is given up. So a server that took over is found by the newest try within 5 seconds, a slow one gets through with the oldest, and nothing piles up that opens all at once.

    "Away or full" begins when a try failed, or when the last connection of the process broke. It broke if the server or the network ended it, or if `database` did because no answer came (rules 47, 48 and 78). It did not if it was closed because nobody used it, or because it was above the share. After that, the first try begins at once, and the pauses of rule 74 count from it, also when no try has failed yet.

    The process then has one connection. For 5 seconds after that one opened, it opens no second one. Then it may have 2, a second later 4, then 8, until `max`. A start in normal times opens as many as it needs at once.
78. Making a connection ready for the next caller has 5 seconds. The caller has the answer before that. Nobody gets the place until the connection is ready, or is closed because that failed or took longer.
79. A connection that nobody used for 30 seconds is closed, also the last one of the pool. The one that was used last is given out first, so those that are not needed grow old.
80. The server ends a transaction in which nothing was sent for 10 seconds: `idle_in_transaction_session_timeout` on PostgreSQL, `idle_transaction_timeout` on MariaDB. Both are set for each transaction, with those of rule 42. So a process that stands still lets go of its locks.
81. If the settings do not name `core.databaseConnections`, `max` is the smaller of 10 and the share of this process: nine tenths of what the server allows the account, divided by the processes that live, rounded down, less the one of rule 5, and at least 1. It is worked out again each time the process says that it lives (RFC 19 rule 37). A connection above it is closed when its caller gives it back. A number in the settings counts as it stands. This is the pool of the shared database. Those of isolated workspaces keep the limit of RFC 35 rule 26.
82. For rule 81, a process counts as living until it was silent for 60 seconds while the database answered. Otherwise the first one after an outage would take the share of all.
83. At the start, the app warns if all processes that live, with the most that each may open, need more connections than the server allows the account. Until each says its own number, all are counted like this one. The warning has the numbers and no address or account. If the account may not ask for the limit, there is no warning, and rule 81 takes 10.

### No statement without its workspace

52. `rows` and `run` throw a `TypeError` for a statement in which a table is not tied to the workspace of the call. It does not reach the server, so it is no failed statement of rules 16 and 17: if the function catches the error, the transaction goes on.
53. A table is tied when a condition that always has to hold says that its `workspace_id` equals the ID of the session, sent as a value, or the `workspace_id` of another tied table. That one stands in the same query or in one around it. Tables that are tied only to each other are not tied.
54. A condition in the `on` of a left join ties only the table that is joined.
55. An insert is tied when each of its rows has the ID of the session as `workspace_id`. An update that sets `workspace_id` is refused.
56. A statement consists only of the parts in this list. Everything else is refused, also what a later version of Kysely brings:

    | Where                 | Allowed                                                                                                                                                                                                                                                                                                                                                            |
    | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
    | `select`              | Tables and inner queries, each also under another name; inner and left joins, each with an `on`; columns, `distinct`, `where`, `group by`, `having`, `order by` with `asc` or `desc`, on PostgreSQL also with `nulls first` or `nulls last` (RFC 17 rule 16), `row_number` over a part and an order (RFC 27), `limit`, `offset`; `union`, `intersect` and `except` |
    | `insert`              | One table and rows of values                                                                                                                                                                                                                                                                                                                                       |
    | `update`              | One table, `set` and `where`                                                                                                                                                                                                                                                                                                                                       |
    | `delete`              | One table and `where`                                                                                                                                                                                                                                                                                                                                              |
    | Conditions and values | Columns, values, brackets, `and`, `or`, `not`, the operators of rule 62, `case`, inner queries, and the `cast` of RFC 21 rule 29                                                                                                                                                                                                                                   |
    | Functions             | `count`, `sum`, `avg`, `min`, `max`, `coalesce`                                                                                                                                                                                                                                                                                                                    |

57. So these are refused, among others: a change of a table, `with`, `merge`, `replace`, `returning`, `ignore`, `on conflict`, `on duplicate key update`, an insert from a query, free text, and any other function. The functions of rule 36 are known. An RFC that needs one more part adds it here, and
    says how it stays tied.
58. `stored("json", …)` throws a `TypeError` if a text in it, also a name, holds the character U+0000. PostgreSQL cannot save it, and MariaDB would. The same holds for more than 31 levels, which MariaDB refuses and PostgreSQL saves, and for `NaN`, an infinite number and half of a surrogate pair, which would be changed without a word. Whoever accepts such a value from outside checks that before.
59. `stored("json", null)` writes an empty column, and not the `null` of JSON. Both are read as `null`, but only one is found by `is null`.
60. Only `where` and `on` tie a table. In `having`, `workspace_id` can be another column that was given this name.
61. Where a query has more than one table, or stands inside another one, a tie names the table in front of each `workspace_id`: `s.workspace_id`. Without it, a table that has no such column takes that of the query around it, and all its rows count.
    The name of a table, or the other name that it was given, stands only once in a query and those around it. If it came twice and the inner table had no `workspace_id`, MariaDB would take the outer one, even with the name in front.
62. These operators are allowed: `=`, `<>`, `!=`, `<`, `<=`, `>`, `>=`, `is`, `is not`, `in`, `not in`, `like`, `not like`, `+`, `-` and `*` between two sides, and `not`, `exists` and `not exists` before one. So these are refused, among others:
    - `#` begins a comment on MariaDB, so the rest of the statement is gone.
    - `||` is an `or` on MariaDB, and stands there without brackets.
    - `between` takes the next `and` as its own if its second value is missing, and with it the tie behind it. The builder does not write that, but a tree made by hand can.
    - `?` and its relatives are read as the place of a value.
63. An `or` stands directly in brackets, or beside another `or`. An `and` stands in brackets too, except beside another `and` and as the whole of a `where`, `on` or `having`. Kysely writes both as they stand in its tree, so without brackets the text could mean something else than what was checked.
    For the same reason, the second half of a `union`, `intersect` or `except` is refused if it has an `order by`, a `limit`, an `offset` or another of these three of its own. Kysely writes no brackets around it, so they would count for the whole. Whoever needs that puts it into an inner query, or into brackets of its own (`parens`): those are written, and then the half is allowed.
64. Each name in a statement, also one that a query gives, matches `^[a-z][a-z0-9_-]*$` and has at most 63 characters. PostgreSQL cuts longer ones, and some MariaDB servers do not tell capitals apart. Then two names that differ here are one for the server.
65. An inner query in `from` or a join needs no tie of its own, but each table in it does. Another table can be tied to it only if the inner query selects `workspace_id` as the plain column of a tied table, by name and under no other. That holds for each half of a `union`, `intersect` or `except`, and through each further inner query. In each half it stands at the same place, and no half has a `*`: a server joins the halves by place, and takes the names from the first.
66. The text of a statement holds no value, except `null`, `true` and `false`. Any other value that is marked as immediate is refused. The builder does so for texts, but a tree made by hand can have one. Kysely does not protect a `\` in it, and with that a value ends its quotes on MariaDB. The builder writes an empty `and` as `1 = 1`, which is refused too: whoever has an empty list writes `true` or `false`.
67. The statement is copied into plain data once, after all plugins of the builder. Each kind, operator and name in the copy is a text, or the statement is refused. The copy is checked, and the text is made from it, without a pause in between. The caller's own `compile` is never used. The ID in the check is the one that `read` or `transaction` got.
    A part that `stored` or another function of `database` made is known by being that object, not by what it looks like. What is in a value is not looked at: a `json` value may look like a part of a statement.
68. The table and the IDs of `lock` and `whole` go through the same checks. Apart from `rows`, `run`, `lock`, `whole` and `claim`, nothing that a session gives reaches the server: every other way of the builder to run something throws a `TypeError`, also after `withPlugin`, `withSchema` and the like.
69. A statement with more than 60,000 values throws a `TypeError` and does not reach the server. Both databases take at most 65,535 in one.
70. `claim` inserts one row, and waits up to 2 seconds for another transaction that is saving one with the same key. It says `"new"`, `"there"` or `"busy"`. After the last two, the transaction can only end. All of it is then undone, and the call still gives what its function returned. `"there"` also comes if another unique index of the table has the value, and `"busy"` also if the row waits for the target of a relation. The row goes through rules 55, 64 and 67 like every insert: with the ID of another workspace it throws a `TypeError` and does not reach the server.
71. `whole` reads every column of the rows with these IDs in the workspace of the session. It locks nothing. Those in `shape` come as in `rows`. Each other one that is not empty stands in `others` by its name, in a form that needs only the type which the server names:

    | Type of the column                      | In `others`                                                               |
    | --------------------------------------- | ------------------------------------------------------------------------- |
    | `bigint`                                | Text with the digits                                                      |
    | `timestamptz`, `timestamp`, `datetime`  | `2026-12-22T10:00:00.000`, a moment in UTC. MariaDB has one type for both |
    | `jsonb`, `json` (`longtext` on MariaDB) | The JSON value                                                            |
    | Every other one of the table in rule 38 | As in that table                                                          |

    Another type gives `database.failed`: no table of the framework has one.
72. `fromOther(form, value)` turns such a value into the form that the column has in a model which knows it. A value that does not fit gives `database.failed`. It never guesses.

### What stays on a connection

84. The settings of rules 28, 42 and 80 and the time of rule 27 are given with each transaction. No setting is expected to be there from before. So it makes no difference whether a program in between shares the connections, and nobody has to find that out.
    - **On PostgreSQL** they stand in the same message as the beginning, and end with the transaction. Only this message, and that of rule 88, hold several statements. Their text is fixed, but for the kind of the transaction and the checked number of rule 27.
    - **On MariaDB** they are sent before the beginning, each statement alone. They count for the session, and the reset of rule 88 takes them away. The driver never gets the option to send several statements in one text (`multipleStatements`): it would count for every statement, and a text with a `;` in it could then add one of somebody else.
85. On PostgreSQL, a kept statement has a name, so that the server reads and checks its text once for each connection. It still makes a new plan each time (`plan_cache_mode` is `force_custom_plan`, with the settings of rule 84): one plan for a small and a huge workspace made a list 59 times slower.
86. The name is made from the whole text of the statement, and from the types of its values if the driver sends them. It is a hash of at least 128 bits, and has at most 63 characters with all that stands in front of it, because PostgreSQL compares no more. No value stands in the text (rule 31). So one name never means two statements.
87. A connection has at most 100 names. Further statements go without one. None is taken away again.
88. After each use, a connection is cleaned of all but its names: `CLOSE ALL; SET SESSION AUTHORIZATION DEFAULT; RESET ALL; UNLISTEN *; SELECT pg_advisory_unlock_all(); DISCARD TEMP; DISCARD SEQUENCES`. On MariaDB the reset of its protocol takes the statements too, and there they have no names.
89. If cleaning fails, or a transaction is still open afterwards, the connection is closed and nobody gets it. On PostgreSQL this has to be looked for: unlike `DISCARD ALL`, the list of rule 88 goes through in an open transaction and leaves it open, and the next caller would save what stands in it. The server says with each answer whether a transaction is open.
90. If the server does not know a name (`26000`) or has it already (`42P05`), this database gets no names any more until it is opened again, and the log says so once (`database.names_off`). This happens behind PgBouncer if its `max_prepared_statements` is 0.
91. If the result of a named statement has another form than before (`0A000`), as after a migration, that statement goes without a name from then on, for this database. The others keep theirs.
92. After an error of rule 90 or 91, what rule 18 repeats runs again, once, at once, and wholly without names: two of its statements can have met the same migration. In a request that reads, that is the one question that met the error, in a new transaction, and not those that had their answer already. Nothing was saved. This does not count for rule 19. If the error comes again, it is `database.failed`.

**Cleaning is certain only on a direct connection.** A program that shares connections by transaction gives them on when the transaction ends. What is sent after that can reach another one. There, only the check of rules 52 to 68 makes sure that nothing is left behind: the statements that it allows cannot leave anything. That `pg_temp` stands last in the `search_path` (rule 42) protects against what somebody else left there.

## Tables and types

No tables.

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
  readonly keyOf?: (constraint: string, table: string) => KeyUse | undefined; // RFC 17 gives it
  readonly onState?: (state: { readonly works: boolean; readonly code?: string }) => void;
  readonly placeOf?: PlaceOf; // RFC 35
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
export interface Whole<S extends Shape> {
  readonly row: Row<S>;
  readonly others: Readonly<Record<string, Json>>; // rule 71: by the name of the column
}
export interface Session {
  readonly workspaceId: string;
  readonly build: Kysely<Record<string, Record<string, unknown>>>;
  rows<const S extends Shape>(query: Compilable<unknown>, shape: S): Promise<readonly Row<S>[]>;
  run(query: Compilable<unknown>): Promise<number>;
  whole<const S extends Shape>(table: string, ids: readonly string[], shape: S): Promise<readonly Whole<S>[]>; // rule 71
  lock(table: string, ids: readonly string[]): Promise<readonly string[]>;
  claim(table: string, row: Readonly<Record<string, unknown>>): Promise<"new" | "there" | "busy">;
  now(): Promise<string>; // the clock of the database, in UTC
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

export interface KeyUse {
  readonly collection: Ref;
  readonly fields: readonly Ref[];
}

export function openDatabase(options: DatabaseOptions): Promise<Database>;
export function tryAgain(): Error; // rule 18
export function fromOther<F extends keyof Forms>(form: F, value: Json): Forms[F]; // rule 72
export function stored<F extends keyof Forms>(form: F, value: Forms[F] | null): Expression<unknown>;
```

`Ref` is that of RFC 13, `Json` that of RFC 8, `Compilable` and `Expression` those of Kysely. `DatabaseError` has `code` and `cause`, and for rules 45 and 46 `collection` and `fields`.

```
packages/core/database/src/
  index.ts
  connect/      connect.ts  postgres.ts  mariadb.ts
  transaction/  transaction.ts  session.ts  tied.ts  errors.ts  values.ts
```

## Errors

| Code                          | When                                                                                      | What the caller can do                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `database.unavailable`        | Rules 1, 5, 7, 20, 47 and 49                                                              | Answer "try later". Nothing was saved                         |
| `database.busy`               | Rule 5                                                                                    | The same                                                      |
| `database.conflict`           | Rule 19                                                                                   | The same                                                      |
| `database.too_slow`           | Rule 27                                                                                   | Ask for less. Nothing was saved                               |
| `database.outcome_unknown`    | Rules 21 and 48                                                                           | Look up the saved result of the request before doing it again |
| `database.unique`             | Another record of the workspace has this value or this ID                                 | Name the field to the person                                  |
| `database.reference`          | The target does not exist in this workspace, or something still points to what is deleted | The caller knows which of the two it did                      |
| `database.failed`             | Any other error of the server: a fault in our code, and rule 92                           | Report it                                                     |
| `database.unsupported_server` | Rule 2                                                                                    | Install one of the versions that the message names            |
| `workspace.missing`           | Rule 10                                                                                   | Run the code for a request, a job or an event                 |

## Security and tenancy

- **Who may do this:** code of the core. The import table gives `database` to no plugin. A plugin runs as trusted code (FND-05), so this stops mistakes, not attacks.
- **What keeps workspaces apart here:** rules 9 to 12. The tables add foreign keys that no link into another workspace passes (RFC 17). The condition on `workspace_id` in each statement comes from `data`, and rules 52 to 68 refuse a statement without it. The leak test of S-024.2 looks at the whole.
- **Row-level security** (TEN-12) can be added later without changing a caller, because every statement already runs in a transaction that knows its workspace.
- **The account of an app** needs no right to create or change tables. Migrations can use another one (RFC 19).
- **A repeat:** a function that runs again must have no effect outside the database (DAT-07). Nothing here can check that.
- **Two at once:** rules 18, 33 and 35.
- **Secrets:** the password is a `Secret`. It is in no error, and neither are the host and the account.

- **What one workspace could leave for the next one:** rules 84 to 92.

## What we did not choose, and why

- **To keep the settings on the connection,** and give them once while connecting. It is faster. But behind PgBouncer each transaction can get another connection, and reading the settings back at the start does not show that reliably: with little load, the same connection comes again.

- **To break off a statement whose caller has gone** (rule 26 only starts no further one). It would need the number of the connection in the server. Behind a program that shares connections, that number can belong to somebody else, and their statement would end. The limit of rule 27 ends it after 5 seconds.

| Alternative                                          | Why not                                                                                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kysely's own drivers and transactions                | It has none for MariaDB, and its MySQL driver expects a pool with callbacks. Repeats, value forms and errors would still be ours                       |
| Finding the form of a value from the result          | A `bigint` column can hold an `integer`, a `bigint` or a `number`. The driver cannot know which, and `data` does                                       |
| Savepoints, so that a failed statement can be passed | One more round trip for each statement that may fail. Checking first is enough so far                                                                  |
| Adding the workspace to each statement here          | A join or an inner query would need the same judgment, and a mistake in it would show nothing. Refusing shows the fault to whoever wrote the statement |
| Repeating after `database.outcome_unknown`           | It could do the same thing twice                                                                                                                       |
| Any UUID as an ID                                    | MariaDB sorts version 4 in another order than PostgreSQL. Version 7 sorts alike on both                                                                |

## How to test it

All of it needs both databases.

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 5, 6  | An address that never answers. A full pool with a server that works: `database.busy`. The same with one that takes statements and never answers, under 200 calls: each gets `database.unavailable`. A pool whose server was restarted, and one whose server is gone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 10       | `undefined`, `null`, empty, a list, an object with `toString`, an ID of version 4, capitals                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 16, 17   | A unique value twice; the function catches the error, and returns, or throws another one. Nothing is saved, on both, and the caller gets the first error, or the other one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 18, 19   | Two transactions that block each other: both are saved in the end. One that is blocked each time: `database.conflict` after 4 tries. The function catches the error: it runs again all the same                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 21       | A proxy cuts the connection after it passed the commit on. The function ran once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 22 to 26 | One case each                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 32       | An update that changes nothing: the same number on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 37 to 42 | One table of values with the edges of each form, written and read on both, with the server and the computer in another time zone, and with an empty `sql_mode` before                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 43 to 46 | A taken ID on both. For each error: neither a password, a host nor a value of a record appears when the whole error is printed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 47 to 49 | A proxy that takes a statement, and one that takes the commit, and never answers: an answer within 6 seconds. A server that is shutting down, on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 42       | With `PGHOST`, `PGPASSWORD` and `PGOPTIONS` set to something else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 50, 51   | Undoing fails: the next call starts with nothing of the one before. A server that is away for a while, under many calls: two reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 52 to 68 | None, another workspace, only in an `or`, a join by `id` alone, an inner query with the same table, the second half of a union, one row of an insert, an update of `workspace_id`, a query as free text and as the name of a function, a schema in front. All with an ID that both workspaces have. Each of rule 57 on both databases, `on duplicate key update` with another workspace among them. Each kind of node that Kysely has: allowed by the list, or refused. The cases of rules 60 to 68 by hand, each on both databases with two workspaces that have the same IDs. For rule 61 also a table without `workspace_id` under a name used outside, and for rule 65 two halves with their columns in another order. Generated statements: what is let through, at least a third, gives and changes nothing of the other workspace, and with one tie taken away it is refused. A refused one never arrives |
| 71, 72   | For each form of rule 38, a column that `shape` does not name, with its highest and lowest value: `fromOther` gives what `rows` gives. A row of another workspace: not there                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 58, 59   | U+0000 in a value and in a name. An empty `json` column is found by `is null`, on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 84 to 92 | Two workspaces on one direct connection: a setting, a role, a temporary table, a lock, a cursor, `LISTEN` and an open transaction are left there, and the second finds none. Through PgBouncer with two connections or more, asked on the one where they were left: no answer of ours changes. With `max_prepared_statements` 0, and with a migration while the app runs: every answer is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 85 to 92 | The 101st statement of a connection has no name, and its answer is right. After an error of rule 90 or 91, the function has run exactly twice, and `database.failed` comes if the error comes again. Two connections meet rule 90, and the log says it once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 84       | On MariaDB, a text with two statements is refused by the server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Tried so far,** on small tables: the settings of a session and the order of IDs on PostgreSQL 16 and MariaDB 11.8; rule 16 on PostgreSQL; the name `PRIMARY` on MariaDB 11.8; the builder of rule 30 and the types of rule 37 without a database; rules 52 to 57 on the tree of Kysely, without a database, with 76 statements on Kysely 0.28.21 and 0.29.9, at about 0.1 milliseconds each. A column without its table (rule 61) gave records of other workspaces on both. **Not tried:** the cases of rules 60 and 62 to 68 on a server, a broken
connection, a server that hangs, rules 50 and 51, `strong` and rule 49 on a cluster, and the question of rule 5.

## Left out

- **SQL that an app writes itself.** It can leave a lock or a temporary table on a connection. On a direct connection, the connection has to be closed after it, because `DISCARD ALL` takes the names away and the driver would not know. Behind a program that shares connections it does not run until its design has an answer (rule 88 is not certain there). To be tried then: the end of the transaction and the cleaning in one message.
- **Support for ProxySQL.** With MariaDB, the first statement of the driver ties each client to one connection, so nothing is shared. With PostgreSQL it works, but single requests took 0.3 seconds in a trial, and names were not tried there.
- A warning when `tls` is `false` for a server on another computer, or when the account may do more than it needs. It comes with the RFC on how an app starts.
- The list of workspaces, isolated ones, and the pools for many databases (S-028). One pool for many databases on MariaDB waits for its test.
- Conditions as SQL. They come with the RFC on reads.
- Reading `global` collections (S-021.4). Their tables have no workspace, so rule 53 refuses them until the RFC on reads says how.
- Work that covers all workspaces of a database, such as sending events on. The RFC that needs it adds the call.
- Where the address of the database stands in the configuration of an app, and who calls `openDatabase`.

## Changes

- 2026-12-23, rule 42: no `Date` between us and a driver. Tried with three time zones.
- 2026-12-23, by RFC 17: rule 42 names the `sql_mode` and switches `foreign_key_checks` on. On a MariaDB server that has it off, a record that points to nobody was saved.
- 2026-12-23, before it is built: rules 60 to 68, and rules 12, 53 and 56 follow them. Reading Kysely 0.29.9 and trying rule 61 on both databases showed statements that look tied and are not.
- 2026-12-23, by RFC 21: rule 40 also names `bigint` and `decimal`, and rule 56 allows the `cast` for them. As text, MariaDB compares them as a `double`: 12 of 2,000 conditions found wrong records.
- 2026-12-23, by RFC 21: rule 69. The limit is from the protocols, and has to be tried on both databases.
- 2026-12-23, by RFC 35 and ADR 5: rules 11 and 12, and `placeOf`. Each database has a pool of its own, also on MariaDB.
- 2026-12-23, by RFC 23: `claim`, rules 68 and 70.
- 2026-12-23, by RFC 24: `tryAgain` in rule 18. A new record whose ID somebody else saves at that moment has to begin again.
- 2026-12-23, by RFC 25: `whole` and `fromOther`, rules 71 and 72. `data` has to keep a column that a newer release added.
- 2026-12-23, rule 56 allows the place of empty values in an order, and rule 68 names `whole`.
- 2026-12-23, by RFC 27: rule 56 allows `row_number`.
- 2026-12-23, rules 42, 49 and 58: settings of a server that changed a result in a trial, two codes for an idle connection, and JSON that the two servers treat differently.
- 2026-12-23, rule 34: on MariaDB, a statement with a list of IDs names the primary key. In a trial on MariaDB 11.8, one with 500 IDs stood still behind rows that it had not asked for, up to about 2,000 rows in the table.
- 2026-12-23, rules 52, 56 and 63: what follows a refused statement, that a join has an `on`, and brackets around the half of a `union`. Found while the check of ties was built.
- 2026-12-23, rule 42: `client_encoding`, `unique_checks` and `pg_temp`. No setting of the account decides how text is read, whether doubles are found and which table is meant.
- 2026-12-23, rule 63: a half in brackets of its own is allowed.
- 2026-12-24, rule 70: what `claim` says about other indexes and relations, and what is left after it. `Session` has `now`, for times that several servers compare.
- 2026-12-24, by RFC 58, rule 15: `read` sees one moment. A request asks for the rights once in a transaction and no longer with each question. At READ COMMITTED, somebody could then get a record that was written after their right had ended. Tried on PostgreSQL 16 and MariaDB 11.8.
- 2026-12-24, rules 73 to 83, and the connection of rule 5 stays open. RFC 20 rule 28: `databaseConnections` has no default any more. A slow server made every try to connect fail, and after an outage each waiting caller tried ten times a second. Not tried yet: the numbers in rules 74 and 77. The slice that builds them does, with 20 processes and room for 60 connections.
- 2026-12-24, rule 77: the younger try is given up, and when "away" begins. With the older one given up, a server that needs 10 seconds to open a connection never got one through. And if all connections broke without a try that failed, each process began with `max`.
- 2026-12-24, rule 18: 1412. MariaDB gives it to a `read` when a migration has rebuilt a table since the first statement, such as for a field that became required. The table is newer than the moment that the `read` sees (rule 15). The next try sees a newer moment and has its rows. At READ COMMITTED it could not happen. Tried on MariaDB 11.8, and PostgreSQL goes on without an error there.
- 2026-12-25, by RFC 64, rule 5: 0.2 seconds in place of 2, while far too many wait.
- 2026-12-25, rules 84 to 92: what stays on a connection, and what is cleaned. Until now no rule said it. Not measured yet: what the names alone save. If it is less than 40 µs for a list, rules 85 to 87 and 90 to 92 are taken out again, and rule 88 becomes `DISCARD ALL`.
- 2026-12-26, rules 89 to 92, while building them: an open transaction has to be looked for after the narrower cleaning, names are switched off for the opened database and not for the process, and the repeat has no names at all. Measured side by side with the version before, all of it together saves about 100 µs of the database for a list, 8 in 100, and 11 to 13 in 100 for a write. In an earlier measurement the names alone saved about 190 µs for a list. So they stay. A name takes about 17 KB on the server, so a connection with 100 names 1.7 MB.
