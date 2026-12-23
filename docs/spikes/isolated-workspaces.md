# Spike: a database for each isolated workspace

Decision: TEN-13, for RFC 35 rules 22, 23 and 26 Result: failed Date: 2026-12-23

## Question and pass mark

> Do rules 22, 23 and 26 of RFC 35 hold on PostgreSQL 16 and MariaDB 11.8?

What would make each rule wrong, as the design names it:

> Rule 22: the account `admin`, with no more than the right to create databases (and on MariaDB to give rights), cannot create `ws_` plus 32 hexadecimal digits, or cannot run the migrations of RFC 19 there. Or creating it again after a stop between two steps fails, or damages what is there.
>
> Rule 23: after the rights were taken from PUBLIC, another account without rights can still connect to or read this database, or sees its name on MariaDB. Or the account of the app cannot read and write there, or can change tables there.
>
> Rule 26: with 12 isolated databases and 200 clients at once, a process ever has more than 50 connections to them, counted on the server. Or a call fails although an idle connection of another pool could have been closed, or a database that hangs keeps calls to the shared one waiting.

How the mark is read, fixed before the first run:

- **Passed** means that none of these happened, on both databases. One of them is a miss for its rule, whatever the reason.
- **The rights of `admin`:** on PostgreSQL `LOGIN CREATEDB` and nothing else. On MariaDB the rights that RFC 19 needs, only on databases whose name begins with `ws_`, with the right to pass them on. If less is enough or more is needed, the report says so. More than that is a miss.
- **The migrations of RFC 19:** the runner is not built yet. So the kinds of steps in its rules 2, 9, 12, 15, 16, 20 and 52 are run by hand, on tables that the package `database` makes. That is no test of the runner.
- **A stop between two steps:** after each step of creating, and in the middle of each statement, the connection is broken. Then all steps run again from the first. Afterwards the database has to be the same as one that was made without a stop, and records that were there have to be there still.
- **Rule 23 is tried from outside:** with a second account that has no rights, one that has rights in the shared database only, and the one of the app. Each statement that has to be refused is sent, and the answer of the server is written down.
- **Counted on the server:** on MariaDB with its own highest number of connections, on PostgreSQL from its log of each connection that begins and ends. A look every few milliseconds could miss the highest moment.
- **A call that fails:** at that moment the pools are looked at. If any connection of another pool is idle, it is a miss. If all 50 are busy, `database.busy` after 2 seconds is what rule 5 of RFC 16 says, and no miss.
- **A database that hangs:** connections to one isolated database go through a small relay that stops passing anything on. Calls to the shared database may then take no longer than 2 seconds at most, and none may fail.
- **The pool is a sketch,** written from rules 25 and 26 and rule 5 of RFC 16. It shows whether the rules can hold, not that later code does.
- **Deliberate faults,** each of which has to be noticed: the right to connect stays with PUBLIC; the app gets the right to change tables; the pools have no common limit; the pools never close an idle connection of another one; a connection counts as closed before the server closed it.

### Changed before the first run

Written on 2026-12-23 at 14:08 UTC. Nothing had run yet. Rules 22 and 23 are as they were. Rule 26 says more now, and is tested in this form:

- **Who gets a connection that becomes free,** while all 50 are open: the call that has waited longest, whichever workspace it is for. If the connection belongs to another pool, it is closed and a new one opened. A workspace that has 5 already cannot get a sixth, so its calls are passed over.
- **The connection that asks the server** (RFC 16 rule 5) does not count among the 50. There is one at most for all isolated pools together. So the server may count 51, and only while such a question is open. Any other count above 50 is a miss.
- **The other way is measured beside it:** a free connection goes to its own pool first. That is no part of the mark. It shows what closing and opening costs, and whether a workspace is left without a connection.
- **The local row** `sys_workspace` is only read by the app in an isolated database, never written. That belongs to rule 23.
- **One more deliberate fault:** each pool asks the server for itself.

## What was run

- PostgreSQL 16.16 and MariaDB 11.8.10, each in a container of its own on one computer, with the drivers `pg` 8.23.1 and `mariadb` 3.5.5.
- **Rule 22:** creating a database and 31 steps on PostgreSQL (109 statements), 27 on MariaDB (97 statements). A stop at each statement, four times: after it, and 0, 1 and 4 ms after it was sent.
- **Rule 23:** from outside, with an account without rights, one with rights in the shared database only, and that of the app.
- **Rule 26:** a sketch of the pools with 12 isolated databases, 200 clients, and 20 more on the shared one. Four loads of 20 seconds: short calls (5 to 25 ms) for any workspace, short calls with a workspace for each client, long calls (0.8 to 1.5 s), and one database that hangs.
- **The computer was not quiet.** Other work ran beside it. So the limits and failures count, but of the speeds only large differences do.

## Results

The result is "failed", because parts of the mark were missed. The misses of rule 22 are small, and RFC 35 has taken over corrections for `template1` and for the gap in rule 23 since. The one that matters is the limit of rule 26 on MariaDB.

| Part of the mark                                                        | PostgreSQL                                           | MariaDB                                         |
| ----------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------- |
| 22: `admin` creates the database and runs all steps                     | met                                                  | met                                             |
| 22: a stop at each statement, then again: no error                      | met, 0 of 436                                        | met, 0 of 388                                   |
| 22: a record that was there is there still                              | met, 336 of 336                                      | met, 296 of 296                                 |
| 22: afterwards the same as without a stop                               | **missed**, 12 of 436                                | **missed**, 12 of 388                           |
| 22: while another account has `template1` open                          | **missed**, `55006`                                  | does not exist there                            |
| 23: another account cannot connect or read, nor see the name on MariaDB | met, after the rights were taken                     | met                                             |
| 23: the app can read and write, and cannot change tables                | met                                                  | met                                             |
| 26: at most 50, and 51 while the server is asked                        | met, 50 and 51                                       | **missed**, 55 to 74                            |
| 26: no call fails beside an idle connection of another pool             | **missed**, 1 call, and 2 to the database that hangs | **missed**, 18 calls to the database that hangs |
| 26: a database that hangs holds up no call to the shared one            | met, 0 failed, 0.32 s at most                        | met, 0 failed, 0.26 s at most                   |

### Rule 22: creating the database

- **What was left behind:** in all 12 cases one empty table named `sys_try_…`, by which the runner finds out what the server can do. It comes from a stop between making it and dropping it. Nothing else differed.
- **`CREATE DATABASE` takes `template1` by itself,** and PostgreSQL refuses that while anybody is connected to it. With `TEMPLATE template0` it works, four at once too. With `template0` the settings can be chosen as well: `C`, `C.UTF-8` and ICU `und` were accepted, and sorted the same with `COLLATE "C"`. With `template1` another one gives `22023`.
- **Rights on MariaDB:** `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP`, `ALTER` and `INDEX`. Without any one of them it failed. `REFERENCES` is not needed, although there are foreign keys. On PostgreSQL `LOGIN CREATEDB` is enough.
- **Eight different workspaces at once** worked on both. The same one twice at once, without the lease of RFC 19, gave an error for one of the two: `XX000` on PostgreSQL, and "already exists" (1050 or 1061) on MariaDB. So the lease is needed.

### Rule 23: who gets in

- **On PostgreSQL there is a gap before the rights are taken.** Until then another account can connect, and it stays connected afterwards. It reads no record (`42501`), but sees the names of the tables.
- **This order closes it:** create with `ALLOW_CONNECTIONS false`, take the rights from PUBLIC, give them to the app, then `ALLOW_CONNECTIONS true`. Meanwhile everybody gets `55000`, a superuser too. After a stop, creating again gives `42P04`, and the other three statements can run again.
- **Every account of a PostgreSQL server sees the names of all databases** in `pg_database`. Nothing tried here changes that. The name holds the ID of the workspace and nothing else.
- **On MariaDB there is no such gap.** The name is not shown in any of the five places that were tried, and an account without rights gets the same answer as for a database that does not exist.
- The app can make a temporary table on PostgreSQL, as long as PUBLIC or the app has that right. It cannot on MariaDB.

### Rule 26: 50 connections for all

Calls answered in 20 seconds, for three ways to give away a connection that becomes free. The first one is the rule.

- **Longest waiter first,** whichever workspace the call is for. This is the rule as it stood when it was tried.
- **Own workspace first:** the connection stays with its workspace. A call for another one gets it only when it is idle.
- **Own first, unless another call has waited 500 ms:** the candidates are the calls for the same workspace, and those for others that have waited 500 ms or more. Of all these together, the one that has waited longest gets it. So a call for the same workspace that has waited longer still goes before one for another. If there is no candidate, the longest waiter of the others gets it.

| Load                                                           | Longest waiter first (the rule) | Own workspace first | Own first, unless another call has waited 500 ms |
| -------------------------------------------------------------- | ------------------------------- | ------------------- | ------------------------------------------------ |
| PostgreSQL: short calls, any workspace                         | 5,034                           | 44,992              | 37,938                                           |
| PostgreSQL: short calls, a workspace for each client           | 4,884                           | 45,153              | 51,994                                           |
| PostgreSQL: connections opened in all four loads               | 6,173                           | 2,906               | 3,729                                            |
| PostgreSQL: most connections, counted on the server            | 51                              | 51                  | 51                                               |
| MariaDB: short calls, any workspace                            | 22,619                          | 17,385              | 30,359                                           |
| MariaDB: short calls, a workspace for each client              | 24,681                          | 65,016              | 46,551                                           |
| MariaDB: connections opened in all four loads                  | 21,394                          | 3,248               | 5,417                                            |
| MariaDB: most connections, counted on the server               | 55                              | 52                  | 52                                               |
| MariaDB: short calls of one workspace that got `database.busy` | 0                               | 183                 | 0                                                |

The numbers are of one run for each way. Two runs of the same way differed by up to a factor of two and a half, because the computer was busy. With long calls all three were alike: 720 to 753 calls, and `database.busy` for about 600, spread over all workspaces.

- **On MariaDB the limit does not hold, although the pools never had more than 50.** The server still counts a connection for a moment after its socket was closed. Up to 18 were seen at once in its list as `Killed`, the oldest for 31 ms. The rule closes and opens so many that these add up: 55 at most in the whole run, and 61 and 74 in two short ones with only the first load. The other two ways open fewer and came to 51 and 52, so they miss the mark by one. These connections count against `max_connections`.
- On PostgreSQL "own first, unless another call has waited 500 ms" misses the mark by one too: 51, nine times, without the connection that asks. For "own workspace first" the two were not told apart, so its 51 may be either.
- On PostgreSQL the count is from its log. Whether it holds the place a little longer than the log says was not tested.
- **Giving it to the call that waited longest costs a lot,** on PostgreSQL most. With more than 50 wanted, nearly each connection that becomes free belongs to another workspace. So it is closed, and a new one is opened, for a call that takes a few milliseconds. In one PostgreSQL run, 3 short calls even waited the whole 2 seconds in vain.
- **"Own workspace first" can leave a workspace without a connection.** On MariaDB, 183 short calls of one workspace waited 2 seconds in vain, and 44 in an earlier run, while the others were served. On PostgreSQL that was not seen. So what the rule prevents does happen.
- **With the limit of 500 ms** it happened in one of two runs on MariaDB, for 42 calls, and not on PostgreSQL. So 500 ms makes it rarer, and does not exclude it.
- **The calls that failed beside an idle connection, under the rule:** nearly all were for the database that hangs. In the cases that were noted, it had 5 connections or more on their way already, so closing another one would not have helped. The other one was a long call on PostgreSQL, in the first of two runs. Its reason was not noted, and in the second run it did not happen.

### The deliberate faults

| Fault                                                   | PostgreSQL                                     | MariaDB                                                                                       |
| ------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The right to connect stays with everybody               | noticed                                        | noticed                                                                                       |
| The app may change tables                               | noticed                                        | noticed                                                                                       |
| No common limit                                         | noticed, 61 connections                        | noticed, 60 by its own count and 61 on the server                                             |
| An idle connection of another pool is never closed      | noticed, 1,870 calls failed beside idle ones   | noticed, but weakly: 7 long calls failed beside idle ones, and 4 in an earlier run, against 0 |
| Each pool asks the server for itself                    | noticed, 54 connections                        | noticed by 177 questions in place of 35. The count of the server, 62, does not tell it apart  |
| A new connection is opened before the old one is closed | **not noticed**, 51 with and without the fault | **not noticed**, 56 beside 55 without the fault                                               |

So the experiment cannot say whether waiting for the close is needed. On PostgreSQL the server closes fast enough either way. On MariaDB waiting does not help enough, because the server counts longer than the socket is open.

**A mistake on the way:** on MariaDB 11.8 `FLUSH STATUS` does not reset `Max_used_connections`; `FLUSH GLOBAL STATUS` does. So the first counts there were too high from one run to the next. They were thrown away, and all seven runs were repeated.

## What was not tested, and why

- **The runner of RFC 19 and the real pools:** neither is built. The steps were run by hand, and the pools are a sketch.
- **Speed on a quiet computer,** and a network between app and server. There, opening a connection takes longer, so it costs more.
- **A workspace that is busy without a pause,** next to others that are not.
- **How the numbers spread:** most ways ran once or twice.
- **More than one process of the app.** Each has 50 connections of its own.
- **A PostgreSQL server that was set up with another encoding than UTF-8.**
- **Galera,** and versions other than the two above.

## What this means

No decision. For whoever makes one:

- **Rule 22:** `TEMPLATE template0` with a named encoding and locale repairs the miss with `template1`. The empty `sys_try_…` table does no harm, but whoever compares a database with the model has to know of it, or the runner removes old ones.
- **Rule 23:** the order above closes the gap.
- **Rule 26, the limit:** a pool can hold 50, but on MariaDB the server can count more. So either the text says "50 in the pools" and `max_connections` gets a margin, or a pause follows each close, or fewer connections are closed.
- **Rule 26, who gets a free connection:** the rule left no workspace out for long, and costs most. "Own workspace first" is fast and left one workspace out. "Own first, unless another call has waited 500 ms" is nearly as fast and left one out in one of three runs. With a shorter time it might not; that was not tried.
- **A fact about the driver of MariaDB:** its `destroy()` opens one more connection to end a running statement. Whoever counts connections must break the socket instead.

## How to repeat it

1. Start each server in a container, with an account `admin` as above, one for the app, one without rights, and one with rights in a shared database only.
2. Make the statements for a small model with the package `database`. Add the steps of RFC 19 rules 2, 9, 12, 15, 16, 20 and 52. Run them with a new `ws_` name, and keep what the server says about columns, indexes and keys.
3. For each statement and each of the four moments: run until there, break the socket, write one record as the app if that is possible, run everything again, and compare.
4. For rule 23, send each statement that has to be refused from each account, also with a name that does not exist, and compare the answers.
5. For rule 26, write pools of 5 for each database with a common limit of 50. Count on PostgreSQL from `log_connections` and `log_disconnections`, on MariaDB with `Max_used_connections` after `FLUSH GLOBAL STATUS`. Give the connection that asks the server a name of its own, so that it can be left out.
6. Put in each fault, and see that it is noticed.
