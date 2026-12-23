# Spike: a database for each isolated workspace

Decision: TEN-13, for RFC 35 rules 22, 23 and 26 Result: not run yet Date: 2026-12-23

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

## Results

Not run yet.
