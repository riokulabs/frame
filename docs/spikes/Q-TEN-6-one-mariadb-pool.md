# Spike: can one MariaDB pool serve many isolated databases?

Decision: TEN-13     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Can one MariaDB pool serve many isolated databases safely?

> Run the leak suite and load test with 300 isolated databases and one 10-connection pool. Pass: no cross-database result, no statement relies on the current database, and p95 is within 10% of one database. Use PostgreSQL 16 or MariaDB 11.8 as applicable.

How the mark is read, fixed before the first run:

- **MariaDB 11.8 only.** On PostgreSQL a connection belongs to one database, so the question does not exist there.
- **The leak suite** does not exist yet. Its rule: the same data, with the same IDs, in every workspace, and every kind of statement run across them. Here: list, one record, join, count, search, insert, update, delete, insert-or-update, a link that must be refused, and the text of errors. 200 clients share the 10 connections for 60 seconds. One request in ten is broken off: rolled back, stopped by a time limit, its connection is cut before the commit, or cut right after the commit was sent.
- **Cross-database result:** a row, a count, a change or an error text from a workspace other than the one asked for. Every row carries the name of its workspace. After the run, the rows of each database are compared with the confirmed writes. A write counts as confirmed when the answer to its commit came. A write that was broken off before the commit must not be there. If the commit was sent and no answer came, the write may be there or not, and both are right; the number of these is reported. All other rows are compared exactly.
- **Relies on the current database:** every connection stands in a trap database with the same tables and false rows. A statement without a database name would read or write there. No false row may come back, and the trap must be unchanged. The same suite then runs on connections without any current database, where such a statement fails.
- **p95 within 10%:** the same requests against one database that holds the same rows of all 300 workspaces, through a pool of the same size. 100 clients, 6 rounds of 10 seconds for each, in changing order. The median of the six values of p95 for 300 databases is at most 1.10 times that for one. This is measured with the default server settings, and with text and prepared statements. All must be met.
- **The noise:** in the same rounds the one database is measured a second time, through a pool of its own. If its median differs from the first by more than 5%, the computer was not quiet enough. The measurement is then repeated, and counts neither as met nor as missed. All attempts are reported.
- **The test itself:** one statement without a database name, and one that names the wrong database, must be noticed.
