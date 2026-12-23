# Spike: can one MariaDB pool serve many isolated databases?

Decision: TEN-13 Result: not finished, the times are missing Date: 2026-12-22

**State:** no result of another database, and no statement that relies on the current one. The comparison of times is not measured yet.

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

## Results so far: the leak suite

MariaDB 11.8.10 with 300 databases of 300 tickets each, and one pool of 10 connections. 200 clients for 60 seconds, over 20 of the databases, so that they meet often.

| Run                                    | Requests | Broken off on purpose | No answer to a commit | From another database | Wrong or lost writes |
| -------------------------------------- | -------- | --------------------- | --------------------- | --------------------- | -------------------- |
| Connections stand in the trap database | 86,004   | 8,765                 | 735                   | **0**                 | **0**                |
| Connections have no current database   | 97,321   | 9,736                 | 816                   | **0**                 | **0**                |

The trap was unchanged, and no statement failed for want of a database.

**Two earlier runs without a current database did not count,** because of mistakes in the test. Neither showed anything from another database:

- The first (72,463 requests) had 96 errors "duplicate entry". The test made the same IDs as in the run before.
- The second (105,108 requests) had 7 differences in the count of writes. It ran on the data of the deliberate mistakes below, and those had left rows of one workspace in the database of another. One of the 7 was looked up by hand, and the right row was there with the right count. The run in the table was made on new data.

**The test itself,** 20 seconds for each mistake:

| Mistake on purpose                                      | Noticed as                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| 1 in 100 table names without a database, trap           | 540 false rows, 21 confirmed rows missing, and the trap changed |
| 1 in 100 table names without a database, no current one | 356 times "No database selected"                                |
| 1 in 500 requests with the wrong database               | 21 empty answers, 7 foreign links accepted, 23 wrong counts     |

### What a request leaves behind on a connection

Not part of the mark. What the next request finds on the same connection of the `mariadb` driver, version 3.5.6:

| Left behind                            | As it comes                          | With `resetAfterUse` |
| -------------------------------------- | ------------------------------------ | -------------------- |
| Current database (`USE`)               | handed on                            | **handed on**        |
| Session variable                       | handed on                            | gone                 |
| Session setting, such as the time zone | handed on                            | gone                 |
| Temporary table                        | handed on, and it hides the real one | gone                 |
| Open transaction                       | gone                                 | gone                 |

So the full name of the database in every statement is what keeps the workspaces apart, and not the pool. A temporary table with the name of a real one goes around it. A plugin should not be able to send statements that leave something behind.

## Not measured yet

p95 within 10% of one database. That needs a quiet computer.
