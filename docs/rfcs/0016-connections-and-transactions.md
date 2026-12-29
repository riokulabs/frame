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
33. `lock` locks the rows with these IDs in one table of the workspace, in the order of their IDs. It gives the IDs that exist. `lockRow` locks one row and gives it too, with a shape like `whole`, as it is after the wait.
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
42. The result does not depend on the settings of the server, the account or the computer. Every statement runs with the time zone UTC, and on MariaDB also with `utf8mb4`, `foreign_key_checks=1`, `unique_checks=1` and the `sql_mode` `STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE`, also when a program between app and server, such as PgBouncer, shares the connections. On PostgreSQL the `search_path` is `public, pg_temp`, because a temporary table would otherwise be found before one in `public`. `DateStyle` is `ISO`, `extra_float_digits` is 1 and `client_encoding` is `UTF8`. On MariaDB `sql_select_limit` is 18446744073709551615, the highest number. `migrate` and `contract` also set `innodb_snapshot_isolation=1` there: without it, a transaction at `REPEATABLE READ` does not hear that a row came in before its lock. With other values, a time could not be read, a `float` came back changed, and only some of the rows came, the last two without an error. No time goes to a driver or comes from it as a `Date`: that of MariaDB, 3.5.5, uses the time zone of the computer for it, whatever its option `timezone` says, and was hours off. Nothing is taken from environment variables or files of the computer, and an absent password means none.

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
    | Functions             | `count`, `sum`, `avg`, `min`, `max`, `coalesce`, and `octet_length` of a column, of JSON on PostgreSQL as `text`                                                                                                                                                                                                                                                   |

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

84. The settings of rules 28, 42 and 80 and the time of rule 27 are given with each transaction. Only a look alone has none (rule 95). No setting is expected to be there from before. So it makes no difference whether a program in between shares the connections, and nobody has to find that out. On a connection that nobody else shares, they also stay ([RFC 81](./0081-who-asks-in-the-same-message.md) rules 1 to 3), and no transaction relies on it.
    - **On PostgreSQL** they stand in the same message as the beginning, and end with the transaction. Only this message, and that of rule 88, hold several statements. Their text is fixed, but for the kind of the transaction and the checked number of rule 27.
    - **On MariaDB** they stand in the statement of rule 102. They count for the session, and the reset of rule 88 takes them away. The driver never gets the option to send several statements in one text (`multipleStatements`): it would count for every statement, and a text with a `;` in it could then add one of somebody else.
85. On PostgreSQL, a kept statement has a name, and no other has one, so that the server reads and checks its text once for each connection. But for rules 104 and 114, it still makes a new plan each time (`plan_cache_mode` is `force_custom_plan`, with the settings of rule 84): one plan for a small and a huge workspace made a list 59 times slower.
86. The name is made from the whole text of the statement, and from the types of its values if the driver sends them. It is a hash of at least 128 bits, and has at most 63 characters with all that stands in front of it, because PostgreSQL compares no more. No value stands in the text (rule 31). So one name never means two statements.
87. A connection has at most 100 names. Further statements go without one. None is taken away again. A name takes about 17 KB on the server.
88. After each use, but for rule 98, a connection is cleaned of all but its names: `CLOSE ALL; SET SESSION AUTHORIZATION DEFAULT; RESET ALL; UNLISTEN *; SELECT pg_advisory_unlock_all(); DISCARD TEMP; DISCARD SEQUENCES`. On MariaDB the reset of its protocol takes the statements too, and there they have no names. RFC 81 rules 5 and 6 say when MariaDB needs no reset.
89. If cleaning fails, or a transaction is still open afterwards, the connection is closed and nobody gets it. On PostgreSQL this has to be looked for: unlike `DISCARD ALL`, the list of rule 88 goes through in an open transaction and leaves it open, and the next caller would save what stands in it. The server says with each answer whether a transaction is open.
90. If the server does not know a name (`26000`) or has it already (`42P05`), this database gets no names any more until it is opened again, and the log says so once (`database.names_off`). This happens behind PgBouncer if its `max_prepared_statements` is 0.
91. If the result of a named statement has another form than before (`0A000`), as after a migration, that statement goes without a name from then on, for this database. The others keep theirs.
92. After an error of rule 90 or 91, what rule 18 repeats runs again, once, at once, and wholly without names: two of its statements can have met the same migration. In a request that reads, that is the one question that met the error, in a new transaction, and not those that had their answer already. Nothing was saved. This does not count for rule 19. If the error comes again, it is `database.failed`.

### Fewer messages

Each message costs the app and the database time, whatever stands in it. These rules send less, and give up none of the rules above.

93. **A look alone.** Two looks are sent as one statement without a transaction and without the settings of rule 84: who has the secret of a token ([RFC 39](./0039-tokens.md) rule 7), and who has the cookie of a sign-in ([RFC 45](./0045-signing-in-with-a-password.md) rule 27). Only the package `database` can send one, and the list of them stands in one place.
94. A look alone says who asks. What the member may do is asked again in the transaction that reads or saves. These things are decided by the look and by nothing after it, as before these rules:
    - that the hash fits, that the token, its secret or the sign-in has not ended, and that nobody signed out;
    - whether somebody signed in lately (`proven`);
    - the scope of a token, which never changes after it was made;
    - who is counted for a limit, and who stands in the log.

    Whoever builds on one of them has to know that it can be as old as the request.
95. Its answer does not depend on what somebody left on the connection (rule 42):
    - Each table, function and type stands with its schema in front. It reads only by keys that are given whole, compares times inside the database, and gives IDs, numbers, truth values and texts of ASCII.
    - On MariaDB, the server may be set to give fewer rows, so `sql_select_limit` stands in the statement, beside the time of rule 96. For the rest, the reset of rule 88 counts, or RFC 81 rule 6 in its place: it takes away what a session has set, such as an old `timestamp`, with which a token that has ended would count again. This holds while each connection of the app keeps its own connection to the server. A program in between that shares them on MariaDB, such as MaxScale with `idle_session_pool_time`, is not supported. The isolation is then that of the server. With one that shows what is not saved yet, a token that is being stopped is refused a moment too early, and nobody has the secret of one that is being made.
96. It has the time of rule 27. On MariaDB, that stands in the statement (`SET STATEMENT max_statement_time = … FOR SELECT …`). On PostgreSQL nothing in one message can say it, so there only `database` stops waiting (rule 47). The server does not notice that while the statement waits for a lock, and keeps the old connection beside the new one. All of this rule is for connections that are not direct; on the others the server itself has the limit ([RFC 81](./0081-who-asks-in-the-same-message.md) rule 4).
    - **So once a look has waited for 1 second or was broken off, the next ones of its kind go in a transaction,** with the settings of rule 84, until one of those has read its rows, or read that there are none. An error is no such answer. Each of the two kinds counts for itself, in each opened database: they read different tables, and one of them can be locked alone.
    - **At most half of `max` connections, rounded up, are busy with a look alone at the same time,** both kinds together. A further look goes in a transaction. This is on purpose: a look that is too slow costs its connection, where a transaction would keep it. So when the database becomes slow, the pool loses half of its connections together at most, once, and opens others when they are needed. Whoever waited for such a look gets `database.unavailable` (rule 47).
    - So while both tables are locked, one process leaves `max` such connections behind at most, however long it lasts and however many ask. They end with the lock. Until then, the processes together can pass their share of rule 81, and a server that is full refuses new connections.
97. It counts like a transaction that reads: for a place among those who wait ([RFC 64](./0064-fair-turns.md)), for what `contract` waits for ([RFC 75](./0075-when-our-own-tables-change.md)), for a repeat (rules 18, 19 and 92), and in a trace.
98. After a look that succeeded, the connection is not cleaned on PostgreSQL, because the look leaves nothing there. After any error it is cleaned as always: another program may have left a role there that may not read, and otherwise each later look would fail too. On MariaDB it is always cleaned.
    - **On PostgreSQL,** if the server says after a look that a transaction is open, the answer is thrown away, the connection is closed, and the look is made once more on another one. The same again gives `database.unavailable`. In a transaction that somebody left open, the time and the records are those of its beginning, so a token that was stopped would count. On MariaDB this is not asked: a server that is set to `autocommit = 0` begins a transaction with the look itself, and the reset before it has ended any other.
99. **The end and the cleaning in one message, on PostgreSQL:** `COMMIT` or `ROLLBACK`, and behind it the list of rule 88. So behind a program that shares connections, the cleaning reaches the connection that was used, and no other one.
100. Whether it was saved is said by the answer to `COMMIT` alone. If the cleaning behind it fails, the caller gets the result. Without an answer to `COMMIT`, rules 18, 21 and 48 hold, with the 5 seconds of rule 48 for the whole message. A server may send its answers only when the message is done, so a connection that breaks in between can give `database.outcome_unknown` for something that is saved.
     - After any error in this message, the connection is closed: the server leaves out what comes behind it, so it is not clean.
101. If the server answers `COMMIT` with `ROLLBACK`, nothing was saved, and the call gives `database.failed`.
102. **One message begins a transaction on MariaDB:** the settings of rule 84, the isolation, whether it may write, and `autocommit = 0`, all in one `SET`, each for the session. The first statement then begins the transaction. The reset of rule 88 takes all of it away.
103. **On MariaDB, a statement without values goes as a text,** which is one message. One with values is prepared first, which makes it two (rule 31 stays). So the beginning and the end are one each.
104. On PostgreSQL, the server may keep the plan of a look alone on a connection that keeps its settings (RFC 81 rule 2). Rule 119 says when it has a name there, and only a look for one secret can have one: it compares with `=`. A look for several compares with a list and never has a name, because a kept plan does not know how long the list is, and could read all tokens of a workspace. A look for one goes by whole keys, and its workspace stands as rule 117 says, so one plan is right for everybody. On any other connection a look has no name, because nothing says there how the server plans.

### Several writes in one message

105. `session.runAll(writes)` takes statements that insert or change rows, sends them as one, and gives the number of rows of each, as `run` does. All are saved or none.
106. Each is looked at by itself, as `run` would (rules 52 to 69), before anything is sent. The most values of rule 69 count for all together.
107. No two of them may name the same table, and none may read: each writes given values only, and finds its rows by their IDs. On PostgreSQL, none sees what another one wrote, and a row that two of them change would keep one of the changes. Otherwise it throws a `TypeError`, and nothing is sent.
108. **On PostgreSQL** it is one statement: `WITH w0 AS (INSERT … RETURNING 1), w1 AS (UPDATE … RETURNING 1) SELECT (SELECT count(*) FROM w0), …`. Foreign keys are looked at when all are done, so their order does not matter.
109. **On MariaDB** it is a block, `BEGIN NOT ATOMIC … END`, which runs them in the order given. So a record comes before what points to it. The values stay apart from the text (rule 31), and behind each, `ROW_COUNT()` goes into a user variable, such as `@fw_rows_0`.
110. An error is that of the one that failed, with its table (rules 43 to 46), and ends the transaction as always (rule 16). On MariaDB, the block sets `@fw_part` before each statement, and after an error of a key `database` asks for it: the server calls each primary key `PRIMARY`, and the text of the block begins with no table.
111. The time of rule 27 and the wait of rule 28 hold for all together.
112. On PostgreSQL, the statement has a name (rule 85) only if each write in it has one row. With more rows there are too many different texts, and each name takes memory on the server (rule 87).
113. **Nothing is declared in the block on MariaDB:** no variable, no parameter, no cursor. MariaDB takes a name in a statement for the declared variable before it looks for a column, also between backticks. Then `where company = ?` would no longer compare the column, and a change would reach the records of others. No column can have a name that begins with `@`. The reset of rule 88 takes those away.

**Cleaning is certain only on a direct connection.** A program that shares connections by transaction gives them on when the transaction ends. What is sent after that can reach another one. There, only the check of rules 52 to 68 makes sure that nothing is left behind: the statements that it allows cannot leave anything. That `pg_temp` stands last in the `search_path` (rule 42) protects against what somebody else left there.

### How PostgreSQL plans a statement

114. **In a `transaction`, PostgreSQL may keep a plan too.** `plan_cache_mode` is `auto` there, and `enable_seqscan` is `off`: a plan that was made while a table was small would otherwise read all of it, and stay when the table has grown. With it, the server takes an index wherever there is one, and rule 117 sees to it that this is the one of the whole key. `jit` is `off` there too: the server puts an enormous cost on a whole table then, and would compile a statement for three rows first, which took 120 ms in place of 0.013.
115. In a `transaction`, only a statement that goes by whole keys has a name: `lock`, `lockRow`, `whole`, `claim`, `runAll`, the clock, and a question of which the framework says so itself, such as who asks or the look for one record. `run` has one only for one new row, or for one change by its whole ID. The new values may be given ones or come from the row itself, and nothing in it reads another table. A look for records by their IDs has one if its condition asks nothing but columns of these records. Every other one goes without a name there, and gets a plan of its own. That is a list in the code of an action, a condition about related records, and whatever a later version adds and nobody has looked at. The code of an app cannot say it.
116. The price of rule 114: a list in the code of an action for which reading the whole table would be best takes longer. With 100,000 records in one company, it was up to 1.8 times as long, and once 3 times, with a related record. Lists that have an index, and those of a company that is a small part of the table, are as quick as before. In a `read`, all stays as rule 85 has it. MariaDB makes its plan each time, and nothing changes there.
117. **On PostgreSQL, the workspace stands as `(select $1)` where a table is asked by its primary key,** with a value, several values or the column of another table for at least the first column behind the workspace. By another unique key, only with all of its columns. A range from an ID to the same ID, with which a lock asks for a version, does not count: in a `transaction`, where no whole table is read (rule 114), the server takes the key for it by itself. So it holds for a record by its ID, several of them, a member by their user, the roles of one member, the links and the history of one record. The session writes it like that by itself, from what stands in the statement, in every kind of transaction and without one. The looks of rule 93 have it in their text. Everywhere else, such as in a list by a relation or another field, also one with which a unique key begins, the workspace stands as a plain value: there the server shall look up how large it is. Right after many rows came in, such a list can read all rows of its workspace, and never those of others. The reason: a value that the server knows while it plans is looked up among the workspaces that it knows. One that came later is not there, counts as empty, and then every other index that begins with `workspace_id` looks as good as the key. After 33,000 rows had come into one workspace at once, the server read all of them to find one, and a request with a token took 75 ms in place of 8. A value from an inner question is not looked up, so the hint of rule 28 of RFC 17 counts.
118. **On PostgreSQL, a plan is kept for a second at most.** The first `transaction` on a connection whose plans can be older begins with `DISCARD PLANS`, in the message of `BEGIN`. While there is one record, all indexes cost the same, so the server can take a wrong one, and it would go on with it after many rows came in: with 100,000 new members, the look at who asks read all of them, and each new record ended after 5 seconds. A plan that is made then is right at once. Each statement costs about 0.3 ms more once in that second. Whoever asks within it can still be too slow, each time until it is over. Behind a program that shares connections, the second counts for the connection of the app, and not for that of the server.
119. **Outside of a transaction, it is the same second, and `DISCARD PLANS` is sent only where it pays.** This is about a look alone and a record by its ID that goes alone (RFC 81 rule 16), on a connection that keeps its settings:
     - If the last `DISCARD PLANS` on this connection was less than a second ago, the statement has a name, and the server may keep its plan. It makes no difference whether a transaction sent it or this rule.
     - Otherwise the statement goes without a name, so it gets a new plan.
     - Behind the fifth one without a name within a second on this connection, `DISCARD PLANS` goes as a message of its own, while the connection is given back. Its caller has the answer already.
     - The second begins when `DISCARD PLANS` is sent, and counts only once it has succeeded. If it fails, the connection is closed, as after a cleaning that fails (rule 89).
     - A list, a look for several, and a record that can have no name do not count among the five, and never send it.

     So an app with few requests sends no message more. Its looks get a new plan each time, as without this rule, and cost the database about 0.1 ms more, because their text is read anew too. The message goes behind an answer and not in front of a look, but whoever comes next can still wait for it, if no other connection is free. That is one in five at most.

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

- **What one workspace could leave for the next one:** rules 84 to 92, and 98 and 99.
- **A look alone** (rules 93 to 98) reads across no workspace: the look at a token names its workspace, and a sign-in belongs to none. Somebody who can change the search path of a shared connection cannot lead it to another table (rule 95). To replace an operator, they would need the right to make one in this database, and with it they could do more.

## What we did not choose, and why

- **To keep the settings on the connection,** and give them once while connecting. It is faster. But behind PgBouncer each transaction can get another connection, and reading the settings back at the start does not show that reliably: with little load, the same connection comes again. Since [RFC 81](./0081-who-asks-in-the-same-message.md), they stay on a direct connection, and each answer that relies on them proves them.

- **To ask for the token inside the transaction that reads.** It would save one message more for a list. But a change checks the caller first, and holds no transaction while the body comes in ([RFC 58](./0058-routes.md)). So there would be two ways, and somebody who comes with an invented token would begin a transaction, as today.

- **To send several messages without waiting for the answers.** It saves waiting and, when tried, no processor time. With the driver of MariaDB, a statement that waits could run as another one.

- **To break off a statement whose caller has gone** (rule 26 only starts no further one). It would need the number of the connection in the server. Behind a program that shares connections, that number can belong to somebody else, and their statement would end. The limit of rule 27 ends it after 5 seconds. The same holds for a look alone, for which rule 96 has another way.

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

| Rules      | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 5, 6    | An address that never answers. A full pool with a server that works: `database.busy`. The same with one that takes statements and never answers, under 200 calls: each gets `database.unavailable`. A pool whose server was restarted, and one whose server is gone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 10         | `undefined`, `null`, empty, a list, an object with `toString`, an ID of version 4, capitals                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 16, 17     | A unique value twice; the function catches the error, and returns, or throws another one. Nothing is saved, on both, and the caller gets the first error, or the other one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 18, 19     | Two transactions that block each other: both are saved in the end. One that is blocked each time: `database.conflict` after 4 tries. The function catches the error: it runs again all the same                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 21         | A proxy cuts the connection after it passed the commit on. The function ran once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 22 to 26   | One case each                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 32         | An update that changes nothing: the same number on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 37 to 42   | One table of values with the edges of each form, written and read on both, with the server and the computer in another time zone, and with an empty `sql_mode` before                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 43 to 46   | A taken ID on both. For each error: neither a password, a host nor a value of a record appears when the whole error is printed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 47 to 49   | A proxy that takes a statement, and one that takes the commit, and never answers: an answer within 6 seconds. A server that is shutting down, on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 42         | With `PGHOST`, `PGPASSWORD` and `PGOPTIONS` set to something else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 50, 51     | Undoing fails: the next call starts with nothing of the one before. A server that is away for a while, under many calls: two reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 52 to 68   | None, another workspace, only in an `or`, a join by `id` alone, an inner query with the same table, the second half of a union, one row of an insert, an update of `workspace_id`, a query as free text and as the name of a function, a schema in front. All with an ID that both workspaces have. Each of rule 57 on both databases, `on duplicate key update` with another workspace among them. Each kind of node that Kysely has: allowed by the list, or refused. The cases of rules 60 to 68 by hand, each on both databases with two workspaces that have the same IDs. For rule 61 also a table without `workspace_id` under a name used outside, and for rule 65 two halves with their columns in another order. Generated statements: what is let through, at least a third, gives and changes nothing of the other workspace, and with one tie taken away it is refused. A refused one never arrives |
| 71, 72     | For each form of rule 38, a column that `shape` does not name, with its highest and lowest value: `fromOther` gives what `rows` gives. A row of another workspace: not there                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 58, 59     | U+0000 in a value and in a name. An empty `json` column is found by `is null`, on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 84 to 92   | Two workspaces on one direct connection: a setting, a role, a temporary table, a lock, a cursor, `LISTEN` and an open transaction are left there, and the second finds none. Through PgBouncer with two connections or more, asked on the one where they were left: no answer of ours changes. With `max_prepared_statements` 0, and with a migration while the app runs: every answer is right                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 85 to 92   | The 101st statement of a connection has no name, and its answer is right. After an error of rule 90 or 91, the function has run exactly twice, and `database.failed` comes if the error comes again. Two connections meet rule 90, and the log says it once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 104, 119   | (PostgreSQL) One member and one token, each asked for ten times, then many more of each from another connection, and a second goes by: the next ten looks and records by their ID read few rows. Fewer than five in a second: no `DISCARD PLANS`. It fails: the connection is closed. A record whose rule asks about related records has no name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 114, 115   | In an action, a list of a workspace with 10 records and then of one with 100,000, over one connection, each asked ten times: each gets the plan that fits it. Five records, the server has looked at them, ten changes, then many records from another connection: the next change reads by the key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 117        | (PostgreSQL) 1,000 workspaces with one row each, and one with 100,000: the server has looked at them, then 33,000 come into another one. The look at a token, a record by its ID, several, a lock, the roles of a member and the history of a record read few rows, by a new and a kept plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 84         | On MariaDB, a text with two statements is refused by the server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 93 to 98   | On a connection where another program left a `search_path` with a table of the same name, `TimeZone`, `DateStyle`, a role that may not read, or an open transaction with an old picture, and on MariaDB, before the reset, an old `timestamp`, with a server that is set to `sql_select_limit` 0 and `READ UNCOMMITTED`: a token that was stopped or has ended does not count, one that is right does, and the next transaction finds nothing of it                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 96         | The table of the tokens is locked for 20 seconds, that of the sign-ins is not, under many requests of both kinds: the server never has more than half of `max` connections of this process beside those that it may have, the looks at a sign-in go on, and all answers are right once the lock is gone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 94         | A role that is taken away between the look and the reading: nothing is shown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 99, 100    | The cleaning fails after `COMMIT` was answered: the call gives its result, and the next one gets another connection. `COMMIT` itself is refused, such as by a key that is checked at the end: the next call finds nothing of it. The connection breaks before the answer: `database.outcome_unknown`. Through PgBouncer with two connections, what was left is gone for the next one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 102, 103   | On MariaDB, a `read` that tries to write is refused and sees one moment, a `transaction` that fails saves nothing, and what a session is afterwards is what it was before. On a server that is set to `autocommit = 0`, all this holds, and a look alone leaves no transaction open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 93 to 103  | How many messages each kind of request sends, exactly, on both ([RFC 58](./0058-routes.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 105 to 111 | On both: the second of three finds a taken ID, a taken value, a target that is not there: nothing of the first is saved, and the error names the right collection and fields. Fields that are called `fw_part`, `fw_rows_0`, `part`, `n0` and `w0`: only the wanted record changes, and to the wanted value. Two with the same table, and one without its workspace: a `TypeError`, and the server gets nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 33         | One waits for a record that another one changes: the row that it gets has the new values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

**Tried so far,** on small tables: the settings of a session and the order of IDs on PostgreSQL 16 and MariaDB 11.8; rule 16 on PostgreSQL; the name `PRIMARY` on MariaDB 11.8; the builder of rule 30 and the types of rule 37 without a database; rules 52 to 57 on the tree of Kysely, without a database, with 76 statements on Kysely 0.28.21 and 0.29.9, at about 0.1 milliseconds each. A column without its table (rule 61) gave records of other workspaces on both. **Not tried:** the cases of rules 60 and 62 to 68 on a server, a broken
connection, a server that hangs, rules 50 and 51, `strong` and rule 49 on a cluster, and the question of rule 5.

**What the names of rule 85 alone save:** about 170 µs of the database for a list. Below 40 µs they would not be worth rules 85 to 87 and 90 to 92.

## Left out

- **SQL that an app writes itself.** It can leave a lock or a temporary table on a connection. On a direct connection, the connection has to be closed after it, because `DISCARD ALL` takes the names away and the driver would not know. Behind a program that shares connections it does not run until its design has an answer (rule 88 is not certain there). To be tried then: the end of the transaction and the cleaning in one message.
- **Support for ProxySQL.** With MariaDB, the first statement of the driver has an `@` in it, which ties each client to one connection, so nothing is shared. A test looks whether it still has one (rule 95). With PostgreSQL it works, but single requests took 0.3 seconds in a trial, and names were not tried there.
- A warning when `tls` is `false` for a server on another computer, or when the account may do more than it needs. It comes with the RFC on how an app starts.
- The list of workspaces, isolated ones, and the pools for many databases (S-028). One pool for many databases on MariaDB waits for its test.
- Conditions as SQL. They come with the RFC on reads.
- Reading `global` collections (S-021.4). Their tables have no workspace, so rule 53 refuses them until the RFC on reads says how.
- Work that covers all workspaces of a database, such as sending events on. The RFC that needs it adds the call.
- Where the address of the database stands in the configuration of an app, and who calls `openDatabase`.
